import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { apiDeps } from '@/lib/api/deps';
import type { FeedPost } from '@/lib/api/feed-pages';
import type { HttpTransport } from '@/lib/api/http';
import { postQueryKey } from '@/lib/api/publication-detail';
import type { SocialEvent } from '@/lib/api/social-events';
import { parseCanvasDocument, type CanvasDocument } from '@/lib/canvas/document';
import type { SceneCarrier } from '@/lib/canvas/carrier';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { IMPRESSION_DWELL_MS, readingTelemetry } from '@/lib/view/reading-telemetry';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubGlobal } from '@/test-support/global-patch';

import { StorySceneLayer } from '@/routes/story-scene-layer';

import { FeedSceneMosaic } from './feed-scene-mosaic';
import { FeedSceneSurface } from './feed-scene-surface';
import ReelSceneStage from './reel-scene-stage';
import { ViewerScenePage } from './viewer-scene-page';

/**
 * **LES HÔTES QUI COUVRENT LA SCÈNE D'UN BOUTON** (#25082) — le fil ouvre la
 * scène au toucher, le réel la met en pause. Un lien posé vit AU-DESSUS de ce
 * bouton, jamais dedans : un lien dans un bouton n'est atteignable ni au
 * clavier ni au lecteur d'écran.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await Promise.all([import('./scene-player'), import('./scene-link-sticker'), import('./scene-content-card')]);
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root | undefined;
let host: HTMLElement | undefined;
let restore: (() => void) | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  restore?.();
  root = undefined;
  restore = undefined;
});

async function mount(node: ReactElement): Promise<HTMLElement> {
  const element = document.createElement('div');
  document.body.append(element);
  host = element;
  const mounted = createRoot(element);
  root = mounted;
  await act(async () => mounted.render(node));
  await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  return element;
}

const sceneWith = (payload: Record<string, unknown>): CanvasDocument => {
  const parsed = parseCanvasDocument({
    v: 3,
    scenes: [{ id: 's1', objects: [{ id: 'k1', kind: 'sticker', anchor: { t: 'free', x: 0.5, y: 0.5 }, plane: 'fg', z: 1, transform: { scale: 1, rotation: 0, opacity: 1 }, payload }] }],
  });
  if (parsed === null) throw new Error('vecteur invalide');
  return parsed;
};

const LINK = sceneWith({ emoji: '🔗', templateId: 'link.pill', slots: { linkUrl: 'https://exemple.fr/page', linkHost: 'exemple.fr' } });
const FIRE = sceneWith({ emoji: '🔥' });
const CARRIER: SceneCarrier = { postId: 'p1', media: [] };

const opened = (): string[] => {
  const urls: string[] = [];
  restore = stubGlobal(window, 'open', ((url: string) => void urls.push(url)) as unknown as typeof window.open);
  return urls;
};

const surface = (document: CanvasDocument, frame: 'page' | 'tile', onOpen?: () => void) => (
  <FeedSceneSurface document={document} sceneIndex={0} carrier={CARRIER} preferredLanguages={['fr']} active frame={frame} authorName="Léa" {...(onOpen === undefined ? {} : { onOpen })} />
);

describe('le fil', () => {
  test('le lien posé s’ouvre sans ouvrir la scène, et le bouton de la scène garde son geste', async () => {
    const urls = opened();
    let scenes = 0;
    const el = await mount(surface(LINK, 'page', () => (scenes += 1)));
    const link = el.querySelector<HTMLAnchorElement>('a')!;
    const button = el.querySelector<HTMLButtonElement>('button')!;
    expect(link.closest('button')).toBeNull();
    expect(button.getAttribute('aria-label')).toBe('Scène partagée par Léa');
    act(() => link.click());
    expect([urls, scenes]).toEqual([['https://exemple.fr/page'], 0]);
    act(() => button.click());
    expect(scenes).toBe(1);
  });

  test('la scène posée au-dessus du bouton laisse passer le toucher partout ailleurs', async () => {
    const el = await mount(surface(LINK, 'page', () => {}));
    expect(el.querySelector('[data-feed-scene-frame]')?.closest('.pointer-events-none')).not.toBeNull();
  });

  test('une tuile, une carte sans ouverture : rien d’activable sur la scène', async () => {
    expect((await mount(surface(LINK, 'tile', () => {}))).querySelector('a')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    expect((await mount(surface(LINK, 'page'))).querySelector('a, button')).toBeNull();
  });

  test('une scène sans lien garde sa forme : la scène dans son bouton', async () => {
    const el = await mount(surface(FIRE, 'page', () => {}));
    expect(el.querySelector('button [data-feed-scene-frame]')).not.toBeNull();
  });
});

describe('le réel', () => {
  const stage = (document: CanvasDocument, mode: 'active' | 'warm' = 'active') => (
    <ReelSceneStage scene={{ document, carrier: CARRIER }} mode={mode} soundOn={false} accent="#4F46E5" language="fr" preferredLanguages={['fr']} onSoundBlocked={() => {}} />
  );
  const playing = (el: HTMLElement) => el.querySelector('[data-reel-scene]')?.getAttribute('data-reel-scene-playing');

  test('le lien posé s’ouvre sans mettre le réel en pause ; ailleurs, le toucher met en pause', async () => {
    const urls = opened();
    const el = await mount(stage(LINK));
    const link = el.querySelector<HTMLAnchorElement>('[data-reel-scene-stage] a')!;
    act(() => link.click());
    expect([urls, playing(el)]).toEqual([['https://exemple.fr/page'], 'true']);
    const surfaceButton = el.querySelector<HTMLButtonElement>('[data-reel-surface]')!;
    expect(link.closest('button')).toBeNull();
    expect(surfaceButton.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => surfaceButton.click());
    expect(playing(el)).toBe('false');
    expect(el.querySelector('[data-reel-play-disc]')).not.toBeNull();
  });

  test('une page voisine ne pose rien d’activable', async () => {
    expect((await mount(stage(LINK, 'warm'))).querySelector('[data-reel-scene-stage] a')).toBeNull();
  });
});

describe('la story et la visionneuse', () => {
  test('dans une story, le lien posé s’ouvre', async () => {
    const urls = opened();
    const el = await mount(
      <StorySceneLayer
        story={{ id: 'st-1', media: [] }}
        document={LINK}
        sceneIndex={0}
        preferredLanguages={['fr']}
        framing={{ canvas: { x: 0, y: 0, width: 360, height: 640 }, scale: 1, offsetY: 0, cornerRadius: 0 }}
        playing={false}
        muted
        onReady={() => {}}
        onDurationKnown={() => {}}
        onPlaybackBlocked={() => {}}
        onSoundAvailability={() => {}}
      />,
    );
    act(() => el.querySelector<HTMLAnchorElement>('[data-scene-object] a')!.click());
    expect(urls).toEqual(['https://exemple.fr/page']);
  });

  const page = (isActive: boolean) => (
    <ViewerScenePage
      entry={{ postId: CARRIER.postId, document: LINK, sceneIndex: 0, carrier: CARRIER, moves: false }}
      isActive={isActive}
      preferredLanguages={['fr']}
      topInset={0}
      label="Scène partagée par Léa"
      pausedOnEntry={false}
    />
  );

  test('en plein écran, la page ACTIVE ouvre le lien ; ses voisines ne posent rien d’activable', async () => {
    const urls = opened();
    const el = await mount(page(true));
    act(() => el.querySelector<HTMLAnchorElement>('[data-scene-object] a')!.click());
    expect(urls).toEqual(['https://exemple.fr/page']);
    act(() => root?.unmount());
    host?.remove();
    expect((await mount(page(false))).querySelector('a')).toBeNull();
  });
});

/**
 * **QUI COMPTE L'IMPRESSION D'UNE PUBLICATION POSÉE** (#26806, miroir
 * `SceneContentReach.countedPostId` d'iOS) — toute scène LUE la compte, même une
 * tuile qui n'ouvre que la scène ; un aperçu et une page voisine montée d'avance,
 * jamais. L'observateur de ce banc voit TOUT à l'écran : seul l'hôte décide.
 */
describe('l’impression d’une publication posée', () => {
  const SHOWN = '66f0c0ffee0000000000c0de';
  const CARD = sceneWith({ emoji: '🔗', templateId: 'link.card', slots: { linkUrl: `https://meeshy.me/reel/${SHOWN}`, linkHost: 'meeshy.me', linkContent: 'REEL' } });
  const REEL: FeedPost = { id: SHOWN, type: 'REEL', createdAt: new Date().toISOString(), content: 'Le mafé', originalLanguage: 'fr', author: { id: 'u1', username: 'amani', displayName: 'Amani', avatar: null } };
  const undo: (() => void)[] = [];
  let shown: string[] = [];

  beforeEach(() => {
    shown = [];
    const record = readingTelemetry.record;
    readingTelemetry.record = (event: SocialEvent) => void (event.type === 'impression' && shown.push(event.postId));
    undo.push(
      () => {
        readingTelemetry.record = record;
      },
      stubGlobal(apiDeps, 'source', 'gateway'),
      stubGlobal(apiDeps, 'transport', { request: () => new Promise(() => {}) } as unknown as HttpTransport),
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

  afterEach(() => undo.splice(0).forEach((back) => back()));

  const countedOn = async (node: ReactElement): Promise<{ readonly host: HTMLElement; readonly counted: readonly string[] }> => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(postQueryKey(SHOWN), REEL);
    const element = await mount(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, IMPRESSION_DWELL_MS + 60)));
    expect(element.querySelector('[data-scene-content="ready"]')).not.toBeNull();
    return { host: element, counted: shown };
  };

  const feed = (frame: 'page' | 'tile', props: { readonly isRead?: boolean; readonly onOpen?: () => void }) => (
    <FeedSceneSurface document={CARD} sceneIndex={0} carrier={CARRIER} preferredLanguages={['fr']} active={false} frame={frame} authorName="Léa" {...props} />
  );

  test('une tuile du fil en compte UNE, et n’ouvre que la scène', async () => {
    const { host: el, counted } = await countedOn(
      <FeedSceneMosaic document={{ ...CARD, scenes: [CARD.scenes[0]!, FIRE.scenes[0]!, FIRE.scenes[0]!] }} carrier={CARRIER} preferredLanguages={['fr']} layout="hero" authorName="Léa" onOpenScene={() => {}} />,
    );
    expect(counted).toEqual([SHOWN]);
    expect(el.querySelector('a')).toBeNull();
    expect(el.querySelector('[data-scene-content]')?.closest('button')).not.toBeNull();
  });

  test('une page lue sans hôte à ouvrir en compte UNE, sans rien d’activable', async () => {
    const { host: el, counted } = await countedOn(feed('page', { isRead: true }));
    expect([counted, el.querySelector('a, button')]).toEqual([[SHOWN], null]);
  });

  test('une page qui s’ouvre en compte UNE, et la carte mène à sa publication', async () => {
    const { host: el, counted } = await countedOn(feed('page', { isRead: true, onOpen: () => {} }));
    expect(counted).toEqual([SHOWN]);
    expect(el.querySelector('a')?.getAttribute('href')).toContain(`/reel/${SHOWN}`);
  });

  test('un aperçu qui ne dit rien n’en compte aucune', async () => {
    expect((await countedOn(feed('page', {}))).counted).toEqual([]);
  });

  const readers = {
    'le réel': (isActive: boolean) => (
      <ReelSceneStage scene={{ document: CARD, carrier: CARRIER }} mode={isActive ? 'active' : 'warm'} soundOn={false} accent="#4F46E5" language="fr" preferredLanguages={['fr']} onSoundBlocked={() => {}} />
    ),
    'le plein écran': (isActive: boolean) => (
      <ViewerScenePage entry={{ postId: CARRIER.postId, document: CARD, sceneIndex: 0, carrier: CARRIER, moves: false }} isActive={isActive} preferredLanguages={['fr']} topInset={0} label="Scène" pausedOnEntry={false} />
    ),
  };

  Object.entries(readers).forEach(([name, page]) => {
    test(`${name} : la page à l’écran en compte UNE`, async () => {
      expect((await countedOn(page(true))).counted).toEqual([SHOWN]);
    });

    test(`${name} : une page voisine montée d’avance n’en compte aucune, et n’ouvre rien`, async () => {
      const { host: el, counted } = await countedOn(page(false));
      expect([counted, el.querySelector('a')]).toEqual([[], null]);
    });
  });
});
