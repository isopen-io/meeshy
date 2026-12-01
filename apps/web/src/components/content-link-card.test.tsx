import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { accentOnMedia } from '@meeshy/shared/utils/accent-on-media';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';
import { contentWebUrl, type ContentLinkTarget } from '@meeshy/shared/utils/content-link';
import { publicationVisualSeed } from '@meeshy/shared/utils/publication-visual-seed';
import { PUBLICATION_VISUAL_PALETTE_COLORS } from '@meeshy/shared/utils/publication-visual-palettes';

import { contentLinkTargetQueryKey } from '@/lib/api/content-card';
import { FEED_QUERY_KEY } from '@/lib/api/feed';
import type { FeedInfiniteData, FeedMedia, FeedPost } from '@/lib/api/feed-pages';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { attachmentSrc } from '@/lib/api/media-url';
import { postQueryKey } from '@/lib/api/publication-detail';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { publicWebOrigin } from '@/lib/links/public-origin';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ContentLinkSlot } from './content-link-card';

/**
 * **LA CARTE VIVANTE D'UN LIEN MEESHY VERS UN CONTENU (#19334, parapluie #19331).**
 *
 * Un lien vers une publication, un réel, une story ou une humeur se déplie en
 * carte : le média, l'auteur, le texte servi par le Prisme du lecteur, les
 * vues et les favoris — lus en direct, cache d'abord. Les témoins lisent les
 * textes du catalogue anglais et jouent la requête jusqu'à la passerelle.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('en');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const POST_ID = '66f0c0ffee0000000000c0de';
const NEXT_ID = '66f0c0ffee0000000000beef';
const POST_PATH = `/api/v1/posts/${POST_ID}`;
const RESOLVE_PATH = '/api/v1/tracking-links/Ab3xYz/resolve';

const reel = (overrides: Partial<FeedPost> = {}): FeedPost => ({
  id: POST_ID,
  type: 'REEL',
  createdAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
  content: 'Bonjour à tous',
  originalLanguage: 'fr',
  translations: { en: { text: 'Good morning everyone' } },
  author: { id: 'u-amani', username: 'amani', displayName: 'Amani Diallo', avatar: null },
  viewCount: 1234,
  likeCount: 12,
  commentCount: 0,
  bookmarkCount: 4,
  isBookmarkedByMe: true,
  ...overrides,
});

const video = (overrides: Partial<FeedMedia> = {}): FeedMedia => ({
  id: 'v1',
  mimeType: 'video/mp4',
  fileUrl: 'posts/v1.mp4',
  thumbnailUrl: 'posts/v1.jpg',
  width: 1080,
  height: 1920,
  duration: 42_000,
  ...overrides,
});

type Reply = ApiResult<unknown> | 'pending';

const transportOf = (replies: Readonly<Record<string, Reply>>) => {
  const calls: HttpRequest[] = [];
  const transport = (async () => ({ ok: false, status: 0, error: 'never' })) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    calls.push(req);
    const reply = replies[`${req.method} ${req.path}`];
    if (reply === 'pending') return new Promise(() => {});
    return reply ?? { ok: false, status: 404, error: 'not found' };
  }) as HttpTransport['request'];
  return { deps: { source: 'gateway' as const, transport }, calls: () => calls };
};

type Mounted = { readonly root: Root; readonly host: HTMLElement };
const mounted: Mounted[] = [];

afterEach(() => {
  mounted.splice(0).forEach(({ root, host }) => {
    act(() => root.unmount());
    host.remove();
  });
});

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const direct = (type: 'POST' | 'REEL' | 'STORY' | 'STATUS' | null = 'REEL', postId = POST_ID): ContentLinkTarget => ({ kind: 'content', postId, type });

const mount = async (params: {
  readonly candidates: readonly ContentLinkTarget[];
  readonly replies?: Readonly<Record<string, Reply>>;
  readonly seed?: (client: QueryClient) => void;
  readonly readerLanguages?: readonly string[];
  readonly excludePostId?: string;
  readonly viewerId?: string;
  readonly onBubbleClick?: () => void;
  readonly bubble?: Readonly<Partial<Record<'onPointerDown' | 'onPointerMove' | 'onContextMenu', () => void>>>;
}) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  params.seed?.(client);
  const { deps, calls } = transportOf(params.replies ?? {});
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const slot = (
    <ContentLinkSlot
      candidates={params.candidates}
      deps={deps}
      language="en"
      readerLanguages={params.readerLanguages ?? ['de', 'en']}
      {...(params.excludePostId === undefined ? {} : { excludePostId: params.excludePostId })}
      {...(params.viewerId === undefined ? {} : { viewerId: params.viewerId })}
    />
  );
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        {params.onBubbleClick === undefined && params.bubble === undefined ? (
          slot
        ) : (
          <div onClick={params.onBubbleClick} {...params.bubble}>
            {slot}
          </div>
        )}
      </QueryClientProvider>,
    );
  });
  await settle();
  return { host, calls, client };
};

const seedPost = (post: FeedPost) => (client: QueryClient) => client.setQueryData(postQueryKey(post.id), post);

const cardOf = (host: HTMLElement) => host.querySelector<HTMLAnchorElement>('a[data-content-card-open]');

describe('la carte d’un contenu — cache d’abord', () => {
  test('une publication déjà connue se peint tout de suite, sans squelette, pendant la relecture', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel()), replies: { [`GET ${POST_PATH}`]: 'pending' } });
    expect(host.querySelector('[data-content-card="loading"]')).toBeNull();
    expect(host.querySelector('[data-content-card="card"]')).not.toBeNull();
    expect(host.textContent).toContain('Amani Diallo');
  });

  test('une carte peinte par le FIL amorce la carte du lien : aucune attente, aucun squelette', async () => {
    const feed: FeedInfiniteData = { pages: [{ posts: [reel()], pagination: { limit: 20, hasMore: false, nextCursor: null } }], pageParams: [undefined] };
    const { host } = await mount({
      candidates: [direct()],
      seed: (client) => client.setQueryData(FEED_QUERY_KEY, feed),
      replies: { [`GET ${POST_PATH}`]: 'pending' },
    });
    expect(host.querySelector('[data-content-card="card"]')).not.toBeNull();
  });

  test('rien de connu : le squelette de la carte, annoncé, sans roue', async () => {
    const { host, calls } = await mount({ candidates: [direct()], replies: { [`GET ${POST_PATH}`]: 'pending' } });
    const skeleton = host.querySelector('[data-content-card="loading"]');
    expect(skeleton?.getAttribute('aria-busy')).toBe('true');
    expect(skeleton?.getAttribute('aria-label')).toBe('Loading the content');
    expect(calls().map((call) => call.path)).toEqual([POST_PATH]);
    expect(calls()[0]?.headers).toEqual({ 'X-Canvas-Caps': '3' });
  });

  test('la passerelle répond : la carte remplace le squelette', async () => {
    const { host } = await mount({ candidates: [direct()], replies: { [`GET ${POST_PATH}`]: { ok: true, data: reel() } } });
    expect(host.querySelector('[data-content-card="card"]')).not.toBeNull();
  });
});

describe('la carte d’un contenu — les états sans carte', () => {
  test('404 (supprimé, expiré, hors audience) : une ligne atténuée, l’icône du type, jamais le lien', async () => {
    const { host } = await mount({ candidates: [direct('STORY')] });
    const line = host.querySelector('[data-content-card="unavailable"]');
    expect(line?.textContent).toBe('This content is no longer available');
    expect(line?.getAttribute('data-content-type')).toBe('STORY');
    expect(host.querySelectorAll('a, button')).toHaveLength(0);
  });

  test('une panne sans rien de connu : rien ne s’ajoute, le lien du texte reste le seul geste', async () => {
    const { host } = await mount({ candidates: [direct()], replies: { [`GET ${POST_PATH}`]: { ok: false, status: 0, error: 'offline' } } });
    expect(host.innerHTML).toBe('');
  });

  test('une panne pendant la relecture d’une carte connue : la carte reste', async () => {
    const { host, calls } = await mount({
      candidates: [direct()],
      seed: (client) => client.setQueryData(postQueryKey(POST_ID), reel(), { updatedAt: Date.now() - 10 * 60_000 }),
      replies: { [`GET ${POST_PATH}`]: { ok: false, status: 503, error: 'down' } },
    });
    expect(calls().map((call) => call.path)).toEqual([POST_PATH]);
    expect(host.querySelector('[data-content-card="card"]')).not.toBeNull();
  });
});

describe('la carte d’un contenu — ce qu’elle montre', () => {
  test('un réel d’une vidéo : portrait, pastille du type, son image de garde, ▶ et sa durée, texte servi au rang 2 du Prisme', async () => {
    const post = reel({ media: [video()] });
    const { host } = await mount({ candidates: [direct()], seed: seedPost(post) });
    const media = host.querySelector<HTMLElement>('[data-content-card-media]');
    expect(media?.getAttribute('data-content-card-media')).toBe('video');
    expect(Number.parseFloat(media?.style.aspectRatio ?? '')).toBe(9 / 16);
    expect(media?.querySelector('img')?.getAttribute('src')).toBe(attachmentSrc('posts/v1.jpg'));
    expect(host.querySelector('[data-content-card-type]')?.textContent).toBe('Reel');
    expect(host.querySelector('[data-content-card-play]')).not.toBeNull();
    expect(host.querySelector('[data-content-card-duration]')?.textContent).toBe('0:42');
    expect(host.querySelector('[data-content-card-slideshow]')).toBeNull();
    const text = host.querySelector('[data-content-card-text]');
    expect(text?.textContent).toBe('Good morning everyone');
    expect(text?.getAttribute('lang')).toBe('en');
  });

  test('trois compteurs sur la face — vues, j’aime, favori — et plus de commentaires ; mon état se lit au liseré, jamais au chiffre', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel({ commentCount: 9 })) });
    const stat = (name: string) => host.querySelector<HTMLElement>(`[data-content-card-stat="${name}"]`);
    expect(stat('views')?.textContent).toBe('1.2K');
    expect(stat('likes')?.textContent).toBe('12');
    expect(stat('comments')).toBeNull();
    expect(stat('favorites')?.textContent).toBe('4');
    expect(stat('favorites')?.hasAttribute('data-on')).toBe(true);
    expect(stat('likes')?.hasAttribute('data-on')).toBe(false);
    expect(stat('views')?.hasAttribute('data-on')).toBe(false);
    expect(stat('views')?.closest('[data-band="stats"]')?.closest('[data-content-card-face]')).not.toBeNull();
  });

  test('l’auteur, l’heure et la pastille du type se posent sur la face, sous un voile ; la légende traduite sous le média', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel({ media: [video()] })) });
    const band = host.querySelector('[data-content-card-author]');
    expect(band?.closest('[data-content-card-face]')).not.toBeNull();
    expect(band?.textContent).toContain('Amani Diallo');
    expect(band?.querySelector('[data-content-card-type]')?.textContent).toBe('Reel');
    expect(host.querySelectorAll('[data-content-card-face] .content-card-veil')).toHaveLength(2);
    const caption = host.querySelector('[data-content-card-text]');
    expect(caption?.closest('[data-content-card-face]')).toBeNull();
    expect(caption?.textContent).toBe('Good morning everyone');
  });

  test('sans média, la face est le visuel Imager tiré par la graine de l’identifiant ; le texte et l’émoji s’y posent, rien dessous', async () => {
    const mood = reel({ type: 'STATUS', moodEmoji: '🌞', content: 'Grand soleil', translations: null, media: [], isBookmarkedByMe: false });
    const { host } = await mount({ candidates: [direct('STATUS')], seed: seedPost(mood) });
    expect(host.querySelector('[data-content-card-media]')).toBeNull();
    const seed = publicationVisualSeed({ id: POST_ID });
    const imager = host.querySelector<HTMLElement>('[data-content-card-imager]');
    expect(imager?.getAttribute('data-content-card-imager')).toBe(PUBLICATION_VISUAL_PALETTE_COLORS[seed.paletteIndex]!.id);
    expect(imager?.getAttribute('data-motif')).toBe(seed.motif);
    expect(imager?.textContent).toContain('🌞');
    expect(imager?.querySelector('[data-content-card-text]')?.textContent).toBe('Grand soleil');
    expect(host.querySelector('[data-content-card-author] [data-content-card-type]')?.textContent).toBe('Mood');
    expect(host.querySelector('.content-card-caption')).toBeNull();
    expect(host.querySelector('[data-content-card-stat="favorites"]')?.hasAttribute('data-on')).toBe(false);
  });

  test('déjà vue : le compteur de vues porte le liseré, et la carte le dit', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel({ isViewedByMe: true })) });
    expect(host.querySelector('[data-content-card-stat="views"]')?.hasAttribute('data-on')).toBe(true);
    expect(host.querySelector('article[data-content-card="card"]')?.getAttribute('aria-label')).toBe('Reel by Amani Diallo. Good morning everyone. 1234 views, viewed by you');
  });

  test('hors d’une conversation, le liseré prend l’accent de l’auteur, assombri jusqu’à 3:1 contre le blanc', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel()) });
    const card = host.querySelector<HTMLElement>('[data-content-card="card"]');
    expect(card?.style.getPropertyValue('--card-ring')).toBe(accentOnMedia(authorAccentColor('u-amani', 'Amani Diallo')));
  });
});

describe('la carte d’un contenu — le geste et l’accessibilité', () => {
  test('« Ouvrir » et le média désignent le contenu à sa place : un réel ouvre le lecteur de réels ; l’auteur ouvre son profil', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel()) });
    expect(host.querySelectorAll('a[data-content-card-open]')).toHaveLength(1);
    expect(cardOf(host)?.getAttribute('href')).toBe(`/reel/${POST_ID}?from=link_preview`);
    const face = host.querySelector('a[data-content-card-face-open]');
    expect(face?.getAttribute('href')).toBe(`/reel/${POST_ID}?from=link_preview`);
    expect(face?.closest('[data-content-card-face]')).not.toBeNull();
    expect(face?.getAttribute('tabindex')).toBe('-1');
    expect(face?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('a[data-content-card-profile]')?.getAttribute('href')).toBe('/u/amani');
    expect(host.querySelectorAll('a')).toHaveLength(3);
  });

  test('le type SERVI choisit la porte ; une humeur ouvre sa page, un type inconnu le détail', async () => {
    const mood = await mount({ candidates: [direct(null)], seed: seedPost(reel({ type: 'STATUS' })) });
    expect(cardOf(mood.host)?.getAttribute('href')).toBe(`/mood/${POST_ID}?from=link_preview`);
    const unknown = await mount({ candidates: [direct(null)], seed: seedPost(reel({ type: 'ARTICLE' })) });
    expect(cardOf(unknown.host)?.getAttribute('href')).toBe(`/feeds/post/${POST_ID}?from=link_preview`);
  });

  test('la carte se prononce une fois : type, auteur, texte, vues ; Copier le lien et Ouvrir sont deux actions nommées ; j’aime et favori se disent sur leurs boutons', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel()) });
    expect(host.querySelector('article[data-content-card="card"]')?.getAttribute('aria-label')).toBe('Reel by Amani Diallo. Good morning everyone. 1234 views');
    expect(cardOf(host)?.getAttribute('aria-label')).toBe('Open');
    expect(host.querySelector('button[data-content-card-copy]')?.getAttribute('aria-label')).toBe('Copy link');
    expect(host.querySelector('[data-content-card-title]')?.closest('[aria-hidden="true"]')).not.toBeNull();
    const like = host.querySelector('button[data-content-card-stat="likes"]');
    expect(like?.getAttribute('aria-label')).toBe('Like, 12');
    expect(like?.getAttribute('aria-pressed')).toBe('false');
    const favorite = host.querySelector('button[data-content-card-stat="favorites"]');
    expect(favorite?.getAttribute('aria-label')).toBe('Favorite, 4');
    expect(favorite?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-content-card-stat="views"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[data-content-card-text]')?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  test('les vues d’un autre ne sont pas une commande ; sur MA publication, elles ouvrent la liste des spectateurs', async () => {
    const other = await mount({ candidates: [direct()], seed: seedPost(reel()), viewerId: 'u-kofi' });
    expect(other.host.querySelector('button[data-content-card-stat="views"]')).toBeNull();
    const mine = await mount({ candidates: [direct()], seed: seedPost(reel()), viewerId: 'u-amani' });
    const views = mine.host.querySelector<HTMLButtonElement>('button[data-content-card-stat="views"]');
    expect(views?.getAttribute('aria-label')).toBe('See who viewed it, 1234');
  });
});

/**
 * **TOUCHER LA CARTE OUVRE LA FEUILLE DE DÉTAIL** (#21167, planche § 1 et 7.2)
 * — au-dessus de la conversation, sans quitter son adresse, comme iOS et
 * Android. Le lien reste dessous : un Cmd+clic ou le clic molette ouvrent
 * toujours le contenu dans un onglet, et un visiteur sans compte suit
 * l'adresse comme avant.
 */
describe('la carte d’un contenu — la feuille de détail', () => {
  const detailSheet = () => document.querySelector<HTMLDialogElement>('dialog[data-publication-detail]');
  const until = async (predicate: () => boolean) => {
    for (let tour = 0; tour < 100 && !predicate(); tour += 1) await settle();
  };
  const click = (init: MouseEventInit = {}) => new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  afterEach(() => {
    detailSheet()?.close();
  });

  test('un toucher ouvre la feuille de la publication, sans changer d’adresse et sans remonter à la bulle', async () => {
    let bubble = 0;
    const address = window.location.href;
    const { host } = await mount({ candidates: [direct('POST')], seed: seedPost(reel({ type: 'POST' })), viewerId: 'u-kofi', onBubbleClick: () => (bubble += 1) });
    const event = click();
    await act(async () => {
      cardOf(host)?.dispatchEvent(event);
    });
    await until(() => detailSheet() !== null);
    expect(event.defaultPrevented).toBe(true);
    expect(detailSheet()?.getAttribute('data-publication-detail')).toBe(POST_ID);
    expect(window.location.href).toBe(address);
    expect(cardOf(host)?.getAttribute('href')).toBe(`/post/${POST_ID}?from=link_preview`);
    expect(bubble).toBe(0);
  });

  test('Cmd+clic : le navigateur garde la main, aucune feuille ne s’ouvre', async () => {
    const { host } = await mount({ candidates: [direct('POST')], seed: seedPost(reel({ type: 'POST' })), viewerId: 'u-kofi' });
    const event = click({ metaKey: true });
    await act(async () => {
      cardOf(host)?.dispatchEvent(event);
    });
    await settle();
    expect(event.defaultPrevented).toBe(false);
    expect(detailSheet()).toBeNull();
  });

  test('un visiteur sans compte suit l’adresse du contenu, comme avant', async () => {
    const { host } = await mount({ candidates: [direct('POST')], seed: seedPost(reel({ type: 'POST' })) });
    await act(async () => {
      cardOf(host)?.dispatchEvent(click());
    });
    await settle();
    expect(detailSheet()).toBeNull();
  });

  test('chaque page d’un diaporama ouvre la même feuille', async () => {
    const post = reel({ type: 'POST', media: [image('i1'), image('i2')] });
    const { host } = await mount({ candidates: [direct('POST')], seed: seedPost(post), viewerId: 'u-kofi' });
    const page = host.querySelector<HTMLAnchorElement>('[data-content-card-page-open]');
    await act(async () => {
      page?.dispatchEvent(click());
    });
    await until(() => detailSheet() !== null);
    expect(detailSheet()?.getAttribute('data-publication-detail')).toBe(POST_ID);
  });

  test('venue d’un lien suivi : la feuille s’ouvre, et le clic se compte comme par /l/<jeton>', async () => {
    const { host, calls } = await mount({
      candidates: [{ kind: 'tracked', token: 'Ab3xYz' }],
      seed: seedPost(reel({ type: 'POST' })),
      viewerId: 'u-kofi',
      replies: { [`GET ${RESOLVE_PATH}`]: { ok: true, data: { kind: 'tracking', isActive: true, targetType: 'POST', targetId: POST_ID } } },
    });
    await act(async () => {
      cardOf(host)?.dispatchEvent(click());
    });
    await until(() => detailSheet() !== null);
    expect(calls().filter((req) => req.method === 'POST' && req.path === '/api/v1/tracking-links/Ab3xYz/click')).toHaveLength(1);
  });
});

describe('la carte d’un contenu — un lien suivi `/l/<jeton>`', () => {
  const tracked: ContentLinkTarget = { kind: 'tracked', token: 'Ab3xYz' };

  test('résolu en contenu, il devient la carte de ce contenu ; le geste passe par le lien suivi, qui compte le clic', async () => {
    const { host } = await mount({
      candidates: [tracked],
      seed: seedPost(reel()),
      replies: { [`GET ${RESOLVE_PATH}`]: { ok: true, data: { kind: 'tracking', isActive: true, targetType: 'REEL', targetId: POST_ID } } },
    });
    expect(host.textContent).toContain('Amani Diallo');
    expect(cardOf(host)?.getAttribute('href')).toBe('/l/Ab3xYz');
  });

  test('une résolution déjà connue ne repart pas sur le réseau', async () => {
    const { host, calls } = await mount({
      candidates: [tracked],
      seed: (client) => {
        client.setQueryData(contentLinkTargetQueryKey('Ab3xYz'), { postId: POST_ID, type: 'REEL' });
        client.setQueryData(postQueryKey(POST_ID), reel());
      },
    });
    expect(host.querySelector('[data-content-card="card"]')).not.toBeNull();
    expect(calls().filter((call) => call.path === RESOLVE_PATH)).toEqual([]);
  });

  test('résolu en autre chose (un site, une invitation), il cède la place au lien de contenu suivant', async () => {
    const { host } = await mount({
      candidates: [tracked, direct('POST', NEXT_ID)],
      seed: seedPost(reel({ id: NEXT_ID, type: 'POST' })),
      replies: { [`GET ${RESOLVE_PATH}`]: { ok: true, data: { kind: 'tracking', isActive: true, targetType: 'EXTERNAL', originalUrl: 'https://example.com' } } },
    });
    expect(cardOf(host)?.getAttribute('href')).toBe(`/post/${NEXT_ID}?from=link_preview`);
  });

  test('pendant la résolution, le squelette ; une passerelle injoignable n’ajoute rien', async () => {
    const pending = await mount({ candidates: [tracked], replies: { [`GET ${RESOLVE_PATH}`]: 'pending' } });
    expect(pending.host.querySelector('[data-content-card="loading"]')).not.toBeNull();
    const offline = await mount({ candidates: [tracked], replies: { [`GET ${RESOLVE_PATH}`]: { ok: false, status: 0, error: 'offline' } } });
    expect(offline.host.innerHTML).toBe('');
  });

  test('une publication ne se cite pas elle-même, même par un lien suivi', async () => {
    const { host } = await mount({
      candidates: [tracked],
      excludePostId: POST_ID,
      replies: { [`GET ${RESOLVE_PATH}`]: { ok: true, data: { kind: 'tracking', isActive: true, targetType: 'POST', targetId: POST_ID } } },
    });
    expect(host.innerHTML).toBe('');
  });
});

const image = (id: string): FeedMedia => ({ id, mimeType: 'image/jpeg', fileUrl: `posts/${id}.jpg`, thumbnailUrl: `posts/${id}-t.jpg`, width: 1200, height: 900 });

const audioMedia: FeedMedia = { id: 'a1', mimeType: 'audio/mpeg', fileUrl: 'posts/a1.mp3', duration: 31_000 };

const canvasObject = (id: string, kind: string, payload: Record<string, unknown>, plane = 'content') => ({
  id,
  kind,
  anchor: { t: 'free', x: 0.5, y: 0.5 },
  plane,
  z: 0,
  transform: { scale: 1, rotation: 0, opacity: 1 },
  payload,
});

const storyScene = (id: string) => ({
  id,
  objects: [canvasObject('bg', 'media', { postMediaId: 'i1', mediaType: 'image', isBackground: true }), canvasObject('t1', 'text', { text: 'Bonjour' }, 'fg')],
});

describe('la carte d’un contenu — le bloc visuel suit ce que le contenu est (#20234)', () => {
  test('plusieurs médias : un diaporama qu’on fait glisser, page par page, dont chaque page ouvre le contenu', async () => {
    const post = reel({ type: 'POST', media: [image('i1'), audioMedia, image('i2'), video()] });
    const { host } = await mount({ candidates: [direct('POST')], seed: seedPost(post) });
    const slideshow = host.querySelector<HTMLElement>('[data-content-card-slideshow]');
    expect(slideshow).not.toBeNull();
    const pages = [...(slideshow?.querySelectorAll<HTMLElement>('[data-content-card-page]') ?? [])];
    expect(pages.map((page) => page.getAttribute('data-content-card-page'))).toEqual(['image', 'image', 'video']);
    expect(pages[0]?.querySelector('a')?.getAttribute('href')).toBe(`/post/${POST_ID}?from=link_preview`);
    expect(pages[1]?.closest('[inert]')).not.toBeNull();
    const track = slideshow?.querySelector<HTMLElement>('[data-content-card-track]');
    expect(track?.getAttribute('aria-label')).toBe('Page 1 of 3');
    expect(track?.closest('a')).toBeNull();
    await act(async () => {
      track?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(track?.getAttribute('aria-label')).toBe('Page 2 of 3');
    expect(host.querySelectorAll('a[data-content-card-open]')).toHaveLength(1);
  });

  test('un son seul : le lecteur, dont Lecture joue sans ouvrir le contenu', async () => {
    const mood = reel({ type: 'STATUS', moodEmoji: '🎧', content: null, translations: null, media: [], audioUrl: 'posts/fond.m4a', audioDuration: 8_000 });
    const { host } = await mount({ candidates: [direct('STATUS')], seed: seedPost(mood) });
    const sound = host.querySelector('[data-content-card-sound]');
    expect(sound?.querySelector('audio')?.getAttribute('src')).toBe(attachmentSrc('posts/fond.m4a'));
    const play = sound?.querySelector<HTMLButtonElement>('[data-banner-audio-toggle]');
    expect(play?.getAttribute('aria-label')).toBe('Play audio');
    expect(play?.closest('a')).toBeNull();
    expect(host.querySelector('[data-content-card-media]')).toBeNull();
    expect(cardOf(host)?.getAttribute('href')).toBe(`/mood/${POST_ID}?from=link_preview`);
  });

  test('sinon, la scène composée, arrêtée, dans le geste qui ouvre la story', async () => {
    const story = reel({ type: 'STORY', content: null, translations: null, media: [image('i1')], storyEffects: { v: 3, scenes: [storyScene('s1')] } });
    const { host } = await mount({ candidates: [direct('STORY')], seed: seedPost(story) });
    const scene = host.querySelector('[data-content-card-scene] [data-feed-scene]');
    expect(scene).not.toBeNull();
    expect(scene?.closest('[data-content-card-face]')).not.toBeNull();
    expect(cardOf(host)?.getAttribute('href')).toBe(`/story/${POST_ID}?from=link_preview`);
    expect(scene?.querySelector('button')).toBeNull();
  });

  test('un document de plusieurs scènes : un diaporama de ses scènes', async () => {
    const story = reel({ type: 'STORY', media: [image('i1')], storyEffects: { v: 3, scenes: [storyScene('s1'), storyScene('s2')] } });
    const { host } = await mount({ candidates: [direct('STORY')], seed: seedPost(story) });
    const pages = host.querySelectorAll('[data-content-card-slideshow] [data-content-card-page="scene"] [data-feed-scene]');
    expect(pages).toHaveLength(2);
  });
});

describe('la carte d’un contenu — le j’aime et le favori, optimistes (#21165)', () => {
  const LIKE_PATH = `/api/v1/posts/${POST_ID}/like`;
  const BOOKMARK_PATH = `/api/v1/posts/${POST_ID}/bookmark`;

  const press = async (host: HTMLElement, name: 'likes' | 'favorites') => {
    await act(async () => {
      host.querySelector<HTMLButtonElement>(`button[data-content-card-stat="${name}"]`)?.click();
    });
    await settle();
  };

  test('aimer : le liseré et +1 avant la réponse, un POST, et le clic ne remonte pas à la bulle', async () => {
    const pendingPath = `/api/v1/posts/${NEXT_ID}/like`;
    const bubbled: string[] = [];
    const { host, calls } = await mount({
      candidates: [direct('REEL', NEXT_ID)],
      seed: seedPost(reel({ id: NEXT_ID })),
      replies: { [`POST ${pendingPath}`]: 'pending' },
      onBubbleClick: () => bubbled.push('bulle'),
    });
    await press(host, 'likes');
    const like = host.querySelector('button[data-content-card-stat="likes"]');
    expect(like?.getAttribute('aria-pressed')).toBe('true');
    expect(like?.hasAttribute('data-on')).toBe(true);
    expect(like?.textContent).toBe('13');
    expect(calls().filter((call) => call.path === pendingPath).map((call) => call.method)).toEqual(['POST']);
    expect(bubbled).toEqual([]);
  });

  test('un refus de la passerelle : retour à l’état d’avant, et l’échec s’annonce', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel()), replies: { [`POST ${LIKE_PATH}`]: { ok: false, status: 403, error: 'forbidden' } } });
    await press(host, 'likes');
    const like = host.querySelector('button[data-content-card-stat="likes"]');
    expect(like?.getAttribute('aria-pressed')).toBe('false');
    expect(like?.textContent).toBe('12');
    expect(host.querySelector('[data-content-card-notice]')?.textContent).toBe('Error liking post');
  });

  test('retirer un favori : le liseré s’éteint, −1, un DELETE ; la réponse fait foi', async () => {
    const { host, calls, client } = await mount({
      candidates: [direct()],
      seed: seedPost(reel()),
      replies: { [`DELETE ${BOOKMARK_PATH}`]: { ok: true, data: { bookmarked: false, bookmarkCount: 3 } } },
    });
    await press(host, 'favorites');
    const favorite = host.querySelector('button[data-content-card-stat="favorites"]');
    expect(favorite?.getAttribute('aria-pressed')).toBe('false');
    expect(favorite?.textContent).toBe('3');
    expect(calls().filter((call) => call.path === BOOKMARK_PATH).map((call) => call.method)).toEqual(['DELETE']);
    expect(client.getQueryData<FeedPost>(postQueryKey(POST_ID))?.isBookmarkedByMe).toBe(false);
  });
});

describe('la carte d’un contenu — la pastille de langue (Prisme)', () => {
  test('sous un média, elle montre l’original sur place, puis revient à la traduction', async () => {
    const { host } = await mount({ candidates: [direct()], seed: seedPost(reel({ media: [video()] })) });
    const toggle = () => host.querySelector<HTMLButtonElement>('.content-card-caption [data-prism-toggle]');
    expect(toggle()).not.toBeNull();
    await act(async () => toggle()?.click());
    expect(host.querySelector('[data-content-card-text]')?.textContent).toBe('Bonjour à tous');
    expect(host.querySelector('[data-content-card-text]')?.getAttribute('lang')).toBe('fr');
    await act(async () => toggle()?.click());
    expect(host.querySelector('[data-content-card-text]')?.textContent).toBe('Good morning everyone');
  });

  test('sans média, elle passe sur la face, dans la bande de l’auteur', async () => {
    const { host } = await mount({ candidates: [direct('POST')], seed: seedPost(reel({ type: 'POST', media: [] })) });
    expect(host.querySelector('[data-content-card-author] [data-prism-toggle]')).not.toBeNull();
  });
});

/**
 * **LA RANGÉE D'ACTION ET LES GESTES DE LA BULLE** (#21175) — le pied de carte
 * porte le titre, le texte servi, « Copier le lien » et « Ouvrir » ; le média
 * n'ouvre que sur un toucher franc, et tout le reste de la carte appartient à
 * la bulle : balayage, appui long, clic.
 */
describe('la carte d’un contenu — la rangée d’action et les gestes de la bulle (#21175)', () => {
  const detailSheet = () => document.querySelector<HTMLDialogElement>('dialog[data-publication-detail]');
  const until = async (predicate: () => boolean) => {
    for (let tour = 0; tour < 100 && !predicate(); tour += 1) await settle();
  };
  const faceOf = (host: HTMLElement) => host.querySelector<HTMLAnchorElement>('a[data-content-card-face-open]');
  const pointer = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true });
  const clickAt = (x: number, y: number) => new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  const withMedia = () => seedPost(reel({ type: 'POST', media: [video()] }));
  afterEach(() => {
    detailSheet()?.close();
  });

  test('le pied de carte : le titre sur une ligne, le texte servi sous le Prisme, puis Copier le lien et Ouvrir', async () => {
    const { host } = await mount({ candidates: [direct('POST')], seed: withMedia(), viewerId: 'u-kofi' });
    const row = host.querySelector<HTMLElement>('[data-content-card-actions]');
    expect(row?.querySelector('[data-content-card-title]')?.textContent).toBe('Post by Amani Diallo');
    expect(row?.querySelector('[data-content-card-text]')?.textContent).toBe('Good morning everyone');
    const controls = [...(row?.querySelectorAll<HTMLElement>('button[data-content-card-copy], a[data-content-card-open]') ?? [])];
    expect(controls.map((control) => (control.hasAttribute('data-content-card-copy') ? 'copy' : 'open'))).toEqual(['copy', 'open']);
  });

  test('toucher le titre ou le texte n’ouvre rien : le clic reste à la bulle', async () => {
    let bubble = 0;
    const { host } = await mount({ candidates: [direct('POST')], seed: withMedia(), viewerId: 'u-kofi', onBubbleClick: () => (bubble += 1) });
    await act(async () => {
      host.querySelector('[data-content-card-text]')?.dispatchEvent(clickAt(10, 10));
      host.querySelector('[data-content-card-title]')?.dispatchEvent(clickAt(10, 10));
    });
    await settle();
    expect(detailSheet()).toBeNull();
    expect(bubble).toBe(2);
  });

  test('Copier le lien écrit l’adresse publique canonique, même venue d’un lien suivi, et le dit sans ouvrir', async () => {
    const written: string[] = [];
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void written.push(text) } });
    try {
      let bubble = 0;
      const { host } = await mount({
        candidates: [{ kind: 'tracked', token: 'Ab3xYz' }],
        seed: seedPost(reel({ type: 'POST' })),
        viewerId: 'u-kofi',
        onBubbleClick: () => (bubble += 1),
        replies: { [`GET ${RESOLVE_PATH}`]: { ok: true, data: { kind: 'tracking', isActive: true, targetType: 'POST', targetId: POST_ID } } },
      });
      await until(() => host.querySelector('button[data-content-card-copy]') !== null);
      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[data-content-card-copy]')?.click();
      });
      await until(() => written.length > 0);
      await settle();
      expect(written).toEqual([contentWebUrl(publicWebOrigin(window.location.origin), 'POST', POST_ID)]);
      expect(host.querySelector('[data-content-card-notice]')?.textContent).toBe('Link copied');
      expect(detailSheet()).toBeNull();
      expect(bubble).toBe(0);
    } finally {
      if (clipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard');
      else Object.defineProperty(navigator, 'clipboard', clipboard);
    }
  });

  test('Ouvrir ouvre la feuille de détail', async () => {
    const { host } = await mount({ candidates: [direct('POST')], seed: withMedia(), viewerId: 'u-kofi' });
    await act(async () => {
      cardOf(host)?.dispatchEvent(clickAt(0, 0));
    });
    await until(() => detailSheet() !== null);
    expect(detailSheet()?.getAttribute('data-publication-detail')).toBe(POST_ID);
  });

  test('un toucher franc sur le média ouvre la feuille', async () => {
    const { host } = await mount({ candidates: [direct('POST')], seed: withMedia(), viewerId: 'u-kofi' });
    await act(async () => {
      faceOf(host)?.dispatchEvent(pointer('pointerdown', 100, 100));
      faceOf(host)?.dispatchEvent(pointer('pointerup', 103, 101));
      faceOf(host)?.dispatchEvent(clickAt(103, 101));
    });
    await until(() => detailSheet() !== null);
    expect(detailSheet()?.getAttribute('data-publication-detail')).toBe(POST_ID);
  });

  test('un balayage commencé sur le média n’ouvre rien, ni feuille ni adresse, et ses pointeurs atteignent la bulle', async () => {
    const seen: string[] = [];
    const address = window.location.href;
    const { host } = await mount({
      candidates: [direct('POST')],
      seed: withMedia(),
      viewerId: 'u-kofi',
      bubble: { onPointerDown: () => seen.push('down'), onPointerMove: () => seen.push('move') },
    });
    const click = clickAt(170, 102);
    await act(async () => {
      faceOf(host)?.dispatchEvent(pointer('pointerdown', 100, 100));
      faceOf(host)?.dispatchEvent(pointer('pointermove', 170, 102));
      faceOf(host)?.dispatchEvent(pointer('pointerup', 170, 102));
      faceOf(host)?.dispatchEvent(click);
    });
    await settle();
    expect(seen).toEqual(['down', 'move']);
    expect(click.defaultPrevented).toBe(true);
    expect(detailSheet()).toBeNull();
    expect(window.location.href).toBe(address);
  });

  test('l’appui long sur le média n’ouvre rien : il reste au menu du message', async () => {
    const seen: string[] = [];
    const { host } = await mount({
      candidates: [direct('POST')],
      seed: withMedia(),
      viewerId: 'u-kofi',
      bubble: { onPointerDown: () => seen.push('down'), onContextMenu: () => seen.push('menu') },
    });
    const realNow = Date.now;
    const clock = { ms: 10_000 };
    Date.now = () => clock.ms;
    try {
      await act(async () => {
        faceOf(host)?.dispatchEvent(pointer('pointerdown', 100, 100));
      });
      clock.ms = 10_500;
      const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      const click = clickAt(100, 100);
      await act(async () => {
        faceOf(host)?.dispatchEvent(menu);
        faceOf(host)?.dispatchEvent(pointer('pointerup', 100, 100));
        faceOf(host)?.dispatchEvent(click);
      });
      expect(seen).toEqual(['down', 'menu']);
      expect(menu.defaultPrevented).toBe(false);
      expect(click.defaultPrevented).toBe(true);
    } finally {
      Date.now = realNow;
    }
    await settle();
    expect(detailSheet()).toBeNull();
  });
});
