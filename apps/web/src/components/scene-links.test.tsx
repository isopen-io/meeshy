import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { SCENE_LINK_STYLES } from '@meeshy/shared/utils/scene-sticker-style';

import type { SocialEvent } from '@/lib/api/social-events';
import type { FeedPost } from '@/lib/api/feed-pages';
import { attachmentSrc } from '@/lib/api/media-url';
import { postQueryKey } from '@/lib/api/publication-detail';
import { apiDeps } from '@/lib/api/deps';
import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import { parseCanvasDocument, type CanvasDocument } from '@/lib/canvas/document';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { IMPRESSION_DWELL_MS, readingTelemetry } from '@/lib/view/reading-telemetry';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubGlobal } from '@/test-support/global-patch';

import type { SceneReach } from './scene-opening';
import ScenePlayer from './scene-player';

/**
 * **UN LIEN, UNE PUBLICATION, UNE MENTION POSÉS SUR UNE SCÈNE** (#25082,
 * #26804, #26805, #26806) — dessinés comme sur iOS, et activables dans un
 * LECTEUR seulement : ni dans le composeur, ni dans une vignette.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const POST_ID = '66f0c0ffee0000000000c0de';

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await Promise.all([import('./scene-link-sticker'), import('./scene-content-card')]);
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

type Mounted = { readonly root: Root; readonly host: HTMLElement };
const mounted: Mounted[] = [];
const restores: (() => void)[] = [];

afterEach(() => {
  mounted.splice(0).forEach(({ root, host }) => {
    act(() => root.unmount());
    host.remove();
  });
  restores.splice(0).reverse().forEach((restore) => restore());
});

const settle = async (rounds = 4): Promise<void> => {
  if (rounds === 0) return;
  await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  await settle(rounds - 1);
};

type Objet = { readonly kind?: string; readonly scale?: number; readonly payload: Record<string, unknown> };

function sceneOf(objet: Objet): CanvasDocument {
  const doc = parseCanvasDocument({
    v: 3,
    scenes: [
      {
        id: 's1',
        objects: [
          {
            id: 'k1',
            kind: objet.kind ?? 'sticker',
            anchor: { t: 'free', x: 0.5, y: 0.5 },
            plane: 'fg',
            z: 1,
            transform: { scale: objet.scale ?? 1, rotation: 0, opacity: 1 },
            payload: objet.payload,
          },
        ],
      },
    ],
  });
  if (doc === null) throw new Error('vecteur invalide');
  return doc;
}

const link = (templateId: string, slots: Record<string, string> = {}): Record<string, unknown> => ({
  emoji: '🔗',
  templateId,
  slots: { linkUrl: 'https://exemple.fr/page', linkHost: 'exemple.fr', ...slots },
  baseSize: 140,
});

const publication = (type = 'REEL') => link('link.card', { linkUrl: `https://meeshy.me/reel/${POST_ID}`, linkHost: 'meeshy.me', linkContent: type });

const reel = (overrides: Partial<FeedPost> = {}): FeedPost => ({
  id: POST_ID,
  type: 'REEL',
  createdAt: new Date().toISOString(),
  content: 'La recette du mafé',
  originalLanguage: 'fr',
  author: { id: 'u-amani', username: 'amani', displayName: 'Amani Diallo', avatar: null },
  media: [{ id: 'v1', mimeType: 'video/mp4', fileUrl: 'posts/v1.mp4', thumbnailUrl: 'posts/v1.jpg', width: 1080, height: 1920 }],
  viewCount: 1234,
  likeCount: 12,
  commentCount: 3,
  ...overrides,
});

async function mount(
  objet: Objet,
  options: { readonly reach?: SceneReach; readonly seed?: (client: QueryClient) => void; readonly onHostEvent?: (type: string) => void } = {},
): Promise<HTMLElement> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  options.seed?.(client);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const hear = (event: { readonly type: string }) => options.onHostEvent?.(event.type);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <div onClick={hear} onPointerDown={hear} onPointerUp={hear} onKeyDown={hear}>
          <ScenePlayer
            document={sceneOf(objet)}
            sceneIndex={0}
            mode="reader"
            playing={false}
            carrier={{ postId: 'p1', media: [] }}
            preferredLanguages={['fr']}
            {...(options.reach === undefined ? {} : { reach: options.reach })}
          />
        </div>
      </QueryClientProvider>,
    );
  });
  await settle();
  return host;
}

const frame = (host: ParentNode) => host.querySelector<HTMLElement>('[data-scene-object]')!;
const anchor = (host: ParentNode) => host.querySelector<HTMLAnchorElement>('[data-scene-object] a');
const holdRequests = () => {
  restores.push(
    stubGlobal(apiDeps, 'transport', { request: () => new Promise(() => {}) } as unknown as HttpTransport),
    stubGlobal(apiDeps, 'source', 'gateway'),
  );
};

describe('un lien posé se dessine dans ses six formes (#25082, #26804)', () => {
  SCENE_LINK_STYLES.forEach((form) =>
    test(`${form} : l’hôte se lit, jamais l’adresse ni le repli 🔗`, async () => {
      const host = await mount({ payload: link(form) });
      const face = host.querySelector(`[data-scene-link="${form}"]`);
      expect(face?.textContent).toContain('exemple.fr');
      expect(face?.textContent).not.toContain('/page');
      expect(frame(host).textContent).not.toContain('🔗');
    }),
  );

  test('la carte, la carte sombre et la note lisent le titre ; la pastille, le bouton et le contour lisent où l’on va', async () => {
    const titled: string[] = [];
    for (const form of SCENE_LINK_STYLES) {
      const host = await mount({ payload: link(form, { linkTitle: 'Une belle page' }) });
      if (host.textContent?.includes('Une belle page')) titled.push(form);
    }
    expect(titled).toEqual(['link.card', 'link.dark', 'link.note']);
  });

  test('le contour est un trait que le navigateur sait peindre : une ombre ne porte aucun style de bordure', async () => {
    const host = await mount({ payload: link('link.outline') });
    const stroke = host.querySelector<HTMLElement>('[data-scene-link="link.outline"]')?.style.boxShadow ?? '';
    expect(stroke.startsWith('inset 0 0 0 max(1.5px, ')).toBe(true);
    expect(stroke).not.toMatch(/solid|dashed|dotted/);
  });

  test('la taille suit le côté du sticker, l’échelle vient du cadre — une seule fois', async () => {
    const host = await mount({ payload: { ...link('link.pill'), baseSize: 270 }, scale: 1.5 });
    expect(host.querySelector<HTMLElement>('[data-scene-link]')?.style.getPropertyValue('--scene-side')).toBe('25cqw');
    expect(frame(host).style.transform).toContain('scale(1.5)');
  });

  test('une forme inconnue garde le repli 🔗', async () => {
    const host = await mount({ payload: link('link.futur') });
    expect(host.querySelector('[data-scene-link]')).toBeNull();
    expect(frame(host).textContent).toBe('🔗');
  });

  test('la carte de lieu lit le nom et le détail', async () => {
    const host = await mount({ payload: { emoji: '📍', templateId: 'location.card', slots: { placeName: 'Café Central', placeDetail: 'Douala' } } });
    expect(host.querySelector('[data-scene-place-card]')?.textContent).toBe('Café CentralDouala');
  });

  test('la scène dit à la loupe ce qui n’est pas un dessin à grossir', async () => {
    const drawn = async (payload: Record<string, unknown>) => (await mount({ payload })).querySelector('[data-scene-object-drawn]') !== null;
    expect(await drawn({ emoji: '🔥' })).toBe(false);
    expect(await drawn(link('link.pill'))).toBe(true);
    expect(await drawn(link('link.futur'))).toBe(true);
    expect(await drawn({ emoji: '📍', templateId: 'location.card', slots: { placeName: 'Café' } })).toBe(true);
  });
});

describe('toucher un lien l’ouvre, dans un lecteur seulement', () => {
  const opened = () => {
    const urls: string[] = [];
    restores.push(stubGlobal(window, 'open', ((url: string) => void urls.push(url)) as unknown as typeof window.open));
    return urls;
  };

  test('hors d’un lecteur, rien n’est activable', async () => {
    const host = await mount({ payload: link('link.card') });
    expect(host.querySelector('a, button')).toBeNull();
    expect(host.querySelector('[data-claims-gesture]')).toBeNull();
  });

  test('dans un lecteur, le lien s’ouvre dehors et garde son geste pour lui', async () => {
    const urls = opened();
    const heard: string[] = [];
    const host = await mount({ payload: link('link.pill') }, { reach: 'open', onHostEvent: (type) => heard.push(type) });
    const target = anchor(host)!;
    expect(target.getAttribute('href')).toBe('https://exemple.fr/page');
    expect(target.getAttribute('rel')).toContain('noopener');
    expect(target.hasAttribute('data-claims-gesture')).toBe(true);
    for (const type of ['pointerdown', 'pointerup']) target.dispatchEvent(new Event(type, { bubbles: true }));
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    act(() => target.click());
    expect(urls).toEqual(['https://exemple.fr/page']);
    expect(heard).toEqual([]);
  });

  test('un lien Meeshy s’ouvre dans l’application', async () => {
    const urls = opened();
    const host = await mount({ payload: link('link.button', { linkUrl: `https://meeshy.me/post/${POST_ID}`, linkHost: 'meeshy.me' }) }, { reach: 'open' });
    act(() => anchor(host)!.click());
    expect(urls).toEqual([]);
    expect(window.location.pathname).toBe(`/post/${POST_ID}`);
    window.history.replaceState(null, '', '/');
  });

  test('une adresse refusée se dessine et n’ouvre rien', async () => {
    const host = await mount({ payload: link('link.card', { linkUrl: 'javascript:alert(1)' }) }, { reach: 'open' });
    expect(host.querySelector('[data-scene-link]')?.textContent).toContain('exemple.fr');
    expect(host.querySelector('a, button')).toBeNull();
  });

  test('la cible tient 44 px, quelle que soit l’échelle de l’objet', async () => {
    const host = await mount({ payload: link('link.pill'), scale: 0.5 }, { reach: 'open' });
    const hit = anchor(host)!.querySelector<HTMLElement>('[data-scene-hit]')!;
    expect([hit.style.minWidth, hit.style.minHeight]).toEqual(['88px', '88px']);
  });
});

describe('la carte d’une publication (#26806)', () => {
  const seed = (post: FeedPost) => (client: QueryClient) => client.setQueryData(postQueryKey(POST_ID), post);

  test('elle montre la couverture, la sorte, l’auteur, la description et les trois compteurs, sans aucun bouton', async () => {
    holdRequests();
    const host = await mount({ payload: publication() }, { reach: 'open', seed: seed(reel()) });
    const card = host.querySelector<HTMLElement>('[data-scene-content="ready"]')!;
    for (const part of ['Réel', 'Amani Diallo', 'La recette du mafé', '12', '3']) expect(card.textContent).toContain(part);
    expect(card.querySelector('img')?.getAttribute('src')).toBe(attachmentSrc('posts/v1.jpg')!);
    expect(card.querySelector('[data-scene-content-views]')?.textContent).toMatch(/1[,.]2\s?k/i);
    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelectorAll('a')).toHaveLength(1);
  });

  test('le toucher ouvre la publication', async () => {
    holdRequests();
    const host = await mount({ payload: publication() }, { reach: 'open', seed: seed(reel()) });
    expect(anchor(host)?.getAttribute('href')).toContain(`/reel/${POST_ID}`);
    expect(anchor(host)?.getAttribute('aria-label')).toContain('Amani Diallo');
    act(() => anchor(host)!.click());
    expect(window.location.pathname).toBe(`/reel/${POST_ID}`);
    window.history.replaceState(null, '', '/');
  });

  test('son nom lu dit aussi les compteurs qu’elle peint', async () => {
    holdRequests();
    const host = await mount({ payload: publication() }, { reach: 'open', seed: seed(reel({ viewCount: 1 })) });
    expect(anchor(host)?.getAttribute('aria-label')).toBe('Réel de Amani Diallo. La recette du mafé. 1 vue. J’aime, 12. 3 commentaires');
  });

  test('une description qui se ponctue elle-même ne reçoit pas un second point', async () => {
    holdRequests();
    const host = await mount({ payload: publication() }, { reach: 'open', seed: seed(reel({ content: 'On y va ? Oui.' })) });
    expect(anchor(host)?.getAttribute('aria-label')).toContain('Réel de Amani Diallo. On y va ? Oui. 1234 vues');
  });

  test('avant la réponse elle tient déjà sa place et sa cible', async () => {
    holdRequests();
    const host = await mount({ payload: publication() }, { reach: 'open' });
    const card = host.querySelector<HTMLElement>('[data-scene-content="loading"]')!;
    expect([card.style.width, card.style.height]).toEqual(['calc(var(--scene-side) * 4.4)', 'calc(var(--scene-side) * 4.3857)']);
    expect(card.textContent).toBe('Réelmeeshy.me');
    expect(anchor(host)?.getAttribute('href')).toContain(`/reel/${POST_ID}`);
  });

  test('indisponible, elle ne montre RIEN de la publication, même connue', async () => {
    restores.push(
      stubGlobal(apiDeps, 'transport', { request: async () => ({ ok: false, status: 404, error: 'introuvable' }) } as unknown as HttpTransport),
      stubGlobal(apiDeps, 'source', 'gateway'),
    );
    const host = await mount({ payload: publication() }, { reach: 'open', seed: (client) => client.setQueryData(postQueryKey(POST_ID), reel(), { updatedAt: 1 }) });
    await settle();
    const card = host.querySelector<HTMLElement>('[data-scene-content]')!;
    expect(card.dataset.sceneContent).toBe('unavailable');
    expect(card.textContent).toBe('RéelCe contenu n’est plus disponible');
    expect(card.querySelector('img')).toBeNull();
    expect(host.innerHTML).not.toContain('Amani');
  });

  test('elle ne pose rien d’activable dans le composeur', async () => {
    holdRequests();
    const host = await mount({ payload: publication() }, { seed: seed(reel()) });
    expect(host.querySelector('[data-scene-content="ready"]')).not.toBeNull();
    expect(host.querySelector('a, button')).toBeNull();
  });
});

describe('une impression, zéro vue', () => {
  let events: SocialEvent[] = [];
  let requests: HttpRequest[] = [];

  beforeEach(() => {
    events = [];
    requests = [];
    const record = readingTelemetry.record;
    readingTelemetry.record = (event) => void events.push(event);
    restores.push(
      () => {
        readingTelemetry.record = record;
      },
      stubGlobal(apiDeps, 'source', 'gateway'),
      stubGlobal(apiDeps, 'transport', {
        request: async (request: HttpRequest) => {
          requests.push(request);
          return { ok: true, data: reel() };
        },
      } as unknown as HttpTransport),
      stubGlobal(
        globalThis,
        'IntersectionObserver',
        class {
          constructor(private readonly callback: IntersectionObserverCallback) {}
          observe(target: Element) {
            queueMicrotask(() => this.callback([{ target, isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
          }
          unobserve() {}
          disconnect() {}
          takeRecords() {
            return [];
          }
        } as unknown as typeof IntersectionObserver,
      ),
    );
  });

  const wait = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, IMPRESSION_DWELL_MS + 60)));

  test('la carte affichée dans un lecteur compte UNE impression de la publication montrée, jamais une vue', async () => {
    await mount({ payload: publication() }, { reach: 'open' });
    await wait();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'impression', postId: POST_ID, source: 'shared_link', surface: 'citation' });
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([`GET /api/v1/posts/${POST_ID}`]);
  });

  test('la carte montrée sans rien ouvrir — une tuile — compte la sienne', async () => {
    const host = await mount({ payload: publication() }, { reach: 'shown' });
    await wait();
    expect(host.querySelector('a, button')).toBeNull();
    expect(events.map((event) => event.type)).toEqual(['impression']);
  });

  test('le composeur n’en compte aucune', async () => {
    await mount({ payload: publication() });
    await wait();
    expect(events).toEqual([]);
  });

  test('une publication indisponible n’en compte aucune', async () => {
    restores.push(stubGlobal(apiDeps, 'transport', { request: async () => ({ ok: false, status: 404, error: 'introuvable' }) } as unknown as HttpTransport));
    await mount({ payload: publication() }, { reach: 'open' });
    await wait();
    expect(events).toEqual([]);
  });
});

describe('une mention posée ouvre le profil (#26805)', () => {
  const mention = { text: '@amani', referenceUserId: 'u-amani', textStyle: 'bold', textColor: 'FFFFFF', backgroundStyle: { type: 'solid', hex: '6366F1' }, frameShape: 'rounded', fontSize: 96 };

  test('dans un lecteur, elle mène au profil de la personne', async () => {
    const host = await mount({ kind: 'text', payload: mention }, { reach: 'open' });
    expect(anchor(host)?.getAttribute('href')).toBe('/u/amani');
    expect(anchor(host)?.textContent).toBe('@amani');
  });

  test('retouchée, elle mène encore à la même personne : l’identité vient de la charge, pas des mots', async () => {
    const host = await mount({ kind: 'text', payload: { ...mention, text: 'Ma sœur' } }, { reach: 'open' });
    expect(anchor(host)?.getAttribute('href')).toBe('/u/u-amani');
    expect(anchor(host)?.textContent).toBe('Ma sœur');
  });

  test('dans le composeur, elle reste un texte ; et un « @pseudo » ordinaire ne devient pas un lien', async () => {
    expect((await mount({ kind: 'text', payload: mention })).querySelector('a')).toBeNull();
    const { referenceUserId: _, ...ordinary } = mention;
    expect((await mount({ kind: 'text', payload: ordinary }, { reach: 'open' })).querySelector('a')).toBeNull();
  });
});
