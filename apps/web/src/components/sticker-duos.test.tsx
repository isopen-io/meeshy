import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { STICKERS_QUERY_KEY, resetFixtureStickersForTests } from '@/lib/api/stickers';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { resetStickerCatalogueForTests } from '@/lib/stickers/catalogue';
import type { Message } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';
import { loadStickerCatalogue } from '@/lib/stickers/catalogue';
import { publishAwaitedStickerTemplatesForTests, useAwaitedStickerTemplates, useThreadStickerDuos } from '@/lib/stickers/use-sticker-duos';
import { forgetRevealedOnceForTests, noteRevealedOnce } from '@/lib/reading-mode/revealed-once';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { STICKER_SIZE_UNIT } from '@meeshy/shared/utils/sticker-size';
import SIZE_VECTORS from '../../../../packages/shared/fixtures/sticker-size/sticker-size.vectors.json';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { catalogueFetch, catalogueFileFetch } from '@/test-support/sticker-catalogue-files';

import { ComposerStickerSheet } from './composer-sticker-sheet';
import { StickerArtwork } from './message-body-blocks';

/**
 * **LES STICKERS À DEUX, À L'ÉCRAN** (#22853) — la bulle qui complète une
 * moitié montre la fusion, légendée dans la langue du lecteur et signée des
 * deux ; la feuille de celui qui est invité à compléter s'ouvre sur ce qui
 * complète.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const realFetch = globalThis.fetch;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadMessagePiecesCatalog('fr');
  await loadStickerPacksCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
  resetFixtureStickersForTests();
  resetStickerCatalogueForTests();
  forgetRevealedOnceForTests();
  sessionStore.setState({ session: { status: 'anonymous' } });
  publishAwaitedStickerTemplatesForTests(null);
  globalThis.fetch = realFetch;
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

describe('la bulle qui complète une moitié', () => {
  test('le côté d’un sticker et d’une fusion suit la loi de taille partagée, vecteurs compris (#22945)', async () => {
    globalThis.fetch = catalogueFetch;
    const fusion = { templateId: 'cat.animes.duo-calin', title: 'Hug for two', language: 'en', authors: ['Alice', 'Bob'] as const };
    const replayed = SIZE_VECTORS.cases.filter(({ input }) => (input.gauge ?? 'medium') === 'medium' && input.conversationWidth > 0 && (input.unit ?? STICKER_SIZE_UNIT) > 0);
    expect(replayed.length).toBeGreaterThan(5);
    // Capturé par descripteur (et non par simple lecture de `window.innerWidth`) pour que
    // `check-test-global-restoration.mjs` reconnaisse une vraie restauration : la boucle
    // repose `innerWidth` à chaque tour, donc un `rendre()` de `global-patch` (qui ne défait
    // que SA PROPRE pose) resterait inerte dès le second tour.
    const avantLargeur = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    try {
      for (const { _label, input, expected } of replayed) {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: input.conversationWidth });
        const unit = input.unit ?? STICKER_SIZE_UNIT;
        const host = input.fused
          ? await mounter.mount(<StickerArtwork sticker={{ templateId: 'cat.animes.duo-calin-b' }} picture={undefined} side={unit} interactive={false} fusion={fusion} />)
          : await mounter.mount(<StickerArtwork sticker={{ templateId: 'perso' }} picture={{ fileUrl: 'https://cdn.example/s.png' }} side={unit} interactive={false} />);
        const selector = input.fused ? '[data-sticker-fusion] img' : 'img';
        for (let i = 0; i < 50 && host.querySelector(selector) === null; i += 1) await act(settle);
        expect({ _label, side: Number(host.querySelector(selector)?.getAttribute('width')) }).toEqual({ _label, side: expected });
        mounter.unmountAll();
      }
    } finally {
      if (avantLargeur) Object.defineProperty(window, 'innerWidth', avantLargeur);
    }
  });

  test('montre la fusion sans sa légende dessinée, avec le titre du lecteur et les deux auteurs', async () => {
    globalThis.fetch = catalogueFetch;
    const fusion = { templateId: 'cat.animes.duo-calin', title: 'Hug for two', language: 'en', authors: ['Alice', 'Bob'] as const };
    const host = await mounter.mount(<StickerArtwork sticker={{ templateId: 'cat.animes.duo-calin-b' }} picture={undefined} side={120} interactive={false} fusion={fusion} />);
    for (let i = 0; i < 50 && host.querySelector('[data-sticker-fusion]') === null; i += 1) await act(settle);

    const img = host.querySelector('[data-sticker-fusion] img');
    expect(img?.getAttribute('alt')).toBe('Hug for two, Alice and Bob');
    expect(Number(img?.getAttribute('width'))).toBe(168);
    expect(decodeURIComponent(img?.getAttribute('src') ?? '')).not.toContain('data-legende');
    expect(host.querySelector('[data-sticker-fusion-title]')?.textContent).toBe('Hug for two');
    expect(host.querySelector('[data-sticker-fusion-authors]')?.textContent).toBe('Alice and Bob');
  });

  test('une bulle sans fusion reste la moitié envoyée', async () => {
    const host = await mounter.mount(<StickerArtwork sticker={{ templateId: 'cat.animes.duo-calin-a' }} picture={undefined} side={120} interactive={false} />);
    expect(host.querySelector('[data-sticker-fusion]')).toBeNull();
    expect(host.querySelector('[data-catalogue-bubble]')?.getAttribute('src')).toBe('/stickers/catalogue/svg/animes/duo-calin-a.svg');
  });
});

describe('la feuille de celui qui est invité à compléter', () => {
  test('s’ouvre sur le catalogue, et ce qui complète la moitié passe avant tout le reste', async () => {
    globalThis.fetch = catalogueFetch;
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    publishAwaitedStickerTemplatesForTests({ messageId: 'm1', templateIds: ['cat.animes.duo-lune-b'] });
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <ComposerStickerSheet onPick={() => {}} onClose={() => {}} />
      </QueryClientProvider>,
    );
    for (let i = 0; i < 50 && host.querySelector('[data-catalogue-completing]') === null; i += 1) await act(settle);

    const section = host.querySelector('[data-catalogue-completing]');
    expect(section?.textContent).toContain('À compléter, à deux');
    expect([...(section?.querySelectorAll('[data-catalogue-sticker]') ?? [])].map((cell) => cell.getAttribute('data-catalogue-sticker'))).toEqual(['animes.duo-lune-b']);
    const panel = host.querySelector('[data-catalogue-panel]');
    expect(panel?.querySelector('section')).toBe(section);
  });
});

const half = (id: string, senderId: string, templateId: string, extra: Partial<Message> = {}): Message =>
  ({
    id,
    conversationId: 'c-a',
    senderId,
    sender: { id: senderId, displayName: senderId === 'u-alice' ? 'Alice' : 'Bob' },
    content: '',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 0,
    readCount: 0,
    reactionCount: 0,
    isEncrypted: false,
    translations: [],
    createdAt: new Date('2026-12-08T09:00:00.000Z'),
    metadata: { sticker: { templateId } },
    ...extra,
  }) as Message;

const OTHER_ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-autre', username: 'autre', displayName: 'Autre' },
} as unknown as AuthenticatedSession;

describe('le fil range ses rangées avec les stickers à deux', () => {
  const load = (language: string) => loadStickerCatalogue(language, catalogueFileFetch);

  test('la moitié absorbée n’a plus de rangée, la suivante porte la fusion, et la moitié ouverte n’est publiée que pour l’autre', async () => {
    const seen: { placed: readonly PlacedMessage[]; awaited: ReturnType<typeof useAwaitedStickerTemplates> } = { placed: [], awaited: null };
    function Probe({ messages, viewerId }: { readonly messages: readonly Message[]; readonly viewerId: string }) {
      seen.placed = useThreadStickerDuos({ messages, interfaceLanguage: 'fr', readerLanguage: 'en', viewerId, load }).placed;
      seen.awaited = useAwaitedStickerTemplates();
      return null;
    }
    const a = half('m1', 'u-alice', 'cat.animes.duo-calin-a');
    const b = half('m2', 'u-bob', 'cat.animes.duo-calin-b', { replyToId: 'm1' });
    await mounter.mount(<Probe messages={[a, b]} viewerId="u-alice" />);
    for (let i = 0; i < 50 && seen.placed[0]?.fusion === undefined; i += 1) await act(settle);
    expect(seen.placed.map((row) => row.message.id)).toEqual(['m2']);
    expect(seen.placed[0]?.fusion?.title).toBe('Hug for two');
    mounter.unmountAll();

    await mounter.mount(<Probe messages={[half('m3', 'u-alice', 'cat.animes.duo-lune-a')]} viewerId="u-bob" />);
    for (let i = 0; i < 50 && seen.awaited === null; i += 1) await act(settle);
    expect(seen.awaited).toEqual({ messageId: 'm3', templateIds: ['cat.animes.duo-lune-b'] });
    mounter.unmountAll();
    expect(await readAwaited()).toBeNull();
  });

  test('une moitié floutée fusionne dès que le lecteur l’a révélée une fois, et l’oublie au changement de compte (#22944)', async () => {
    const seen: { placed: readonly PlacedMessage[] } = { placed: [] };
    function Probe({ messages }: { readonly messages: readonly Message[] }) {
      seen.placed = useThreadStickerDuos({ messages, interfaceLanguage: 'fr', readerLanguage: 'en', viewerId: 'u-carol', load }).placed;
      return null;
    }
    const a = half('m1', 'u-alice', 'cat.animes.duo-calin-a', { isBlurred: true });
    const b = half('m2', 'u-bob', 'cat.animes.duo-calin-b', { replyToId: 'm1' });
    await mounter.mount(<Probe messages={[a, b]} />);
    for (let i = 0; i < 20; i += 1) await act(settle);
    expect(seen.placed.map((row) => row.message.id)).toEqual(['m1', 'm2']);

    await act(() => noteRevealedOnce('m1'));
    for (let i = 0; i < 50 && seen.placed[1]?.fusion === undefined; i += 1) await act(settle);
    expect(seen.placed.map((row) => row.message.id)).toEqual(['m1', 'm2']);
    expect(seen.placed[1]?.fusion?.title).toBe('Hug for two');

    await act(() => sessionStore.setState({ session: OTHER_ACCOUNT }));
    expect(seen.placed[1]?.fusion).toBeUndefined();
  });
});

async function readAwaited(): Promise<ReturnType<typeof useAwaitedStickerTemplates>> {
  let value: ReturnType<typeof useAwaitedStickerTemplates> = null;
  function Read() {
    value = useAwaitedStickerTemplates();
    return null;
  }
  await mounter.mount(<Read />);
  return value;
}
