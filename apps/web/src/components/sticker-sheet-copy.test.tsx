import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { parseStickerCopy } from '@meeshy/shared/types/sticker-copy';
import type { StickerDefinition } from '@meeshy/shared/types/sticker-definition';

import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { STICKERS_QUERY_KEY, resetFixtureStickersForTests } from '@/lib/api/stickers';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { resetStickerCatalogueForTests } from '@/lib/stickers/catalogue';
import { resetAddedStickersForTests } from '@/lib/stickers/received';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { catalogueFetch } from '@/test-support/sticker-catalogue-files';

import { ComposerStickerSheet } from './composer-sticker-sheet';
import type { PickedSticker } from './composer-sticker-sheet';
import { StickerArtwork } from './message-body-blocks';
import { StickerSheet } from './sticker-sheet';
import { isolateSessionStore } from '@/test-support/session-isolation';

isolateSessionStore();

/**
 * **COPIER UN STICKER AVEC SON SENS** (#22809) — la fiche d'un sticker du
 * catalogue DIT ce qu'il veut dire, « Copier » pose au presse-papier le lien
 * qui le refait (Instant compris), et le sticker entre dans « Mes stickers »
 * avec son humeur, ses titres et ses mots-clés.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const realFetch = globalThis.fetch;
const written: string[] = [];
let rendreClipboard: RendreGlobal = () => {};

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  rendreClipboard = stubGlobal(navigator, 'clipboard', { writeText: async (text: string) => void written.push(text) });
  await loadInterfaceCatalog('fr');
  await loadMessagePiecesCatalog('fr');
});

afterAll(async () => {
  rendreClipboard();
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
  resetFixtureStickersForTests();
  resetAddedStickersForTests();
  resetStickerCatalogueForTests();
  written.length = 0;
  globalThis.fetch = realFetch;
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

const open = async (templateId: string, slots?: Readonly<Record<string, string>>) => {
  globalThis.fetch = catalogueFetch;
  appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <StickerSheet sticker={{ templateId, ...(slots === undefined ? {} : { slots }) }} picture={{ fileUrl: 'attachments/recu.png' }} onClose={() => {}} />
    </QueryClientProvider>,
  );
  for (let i = 0; i < 8 && host.querySelector('[data-sticker-meaning]') === null; i += 1) await act(settle);
  return host;
};

describe('copier un sticker du catalogue', () => {
  test('la fiche dit le titre, l’humeur et les mots-clés du sticker', async () => {
    const host = await open('cat.fait-main.jeune-jpp');
    const meaning = host.querySelector('[data-sticker-meaning]');
    expect(meaning?.textContent).toContain('JPP');
    expect(meaning?.textContent).toContain('Fatigue');
    expect(meaning?.textContent).toContain('jpp');
  });

  test('« Copier » pose le lien qui refait le sticker, et le range dans « Mes stickers » avec son sens', async () => {
    const host = await open('cat.fait-main.jeune-jpp');
    await mounter.click(host.querySelector('[data-sticker-copy]'));
    await act(settle);
    await act(settle);
    expect(written).toHaveLength(1);
    expect(parseStickerCopy(written[0] ?? '')).toEqual({ templateId: 'cat.fait-main.jeune-jpp' });
    const library = appQueryClient.getQueryData<readonly StickerDefinition[]>(STICKERS_QUERY_KEY) ?? [];
    expect(library).toHaveLength(1);
    expect(library[0]?.semantics?.mood).toBe('fatigue');
    expect(library[0]?.semantics?.templateId).toBe('cat.fait-main.jeune-jpp');
    expect(library[0]?.semantics?.keywords?.fr).toContain('jpp');
    expect(host.querySelector('[data-sticker-notice]')?.textContent).toContain('copié');
  });

  test('un Instant copié garde ses valeurs dans le lien', async () => {
    const host = await open('cat.instants.heure-cadran', { time: '18:42' });
    await mounter.click(host.querySelector('[data-sticker-copy]'));
    await act(settle);
    expect(parseStickerCopy(written[0] ?? '')).toEqual({ templateId: 'cat.instants.heure-cadran', slots: { time: '18:42' } });
  });
});

describe('la bulle d’un sticker du catalogue', () => {
  test('sert le SVG animé du catalogue, et l’image jointe s’il ne se charge pas', async () => {
    const host = await mounter.mount(<StickerArtwork sticker={{ templateId: 'cat.fait-main.jeune-jpp' }} picture={{ fileUrl: 'attachments/repli.png' }} side={160} interactive={false} />);
    const img = host.querySelector<HTMLImageElement>('[data-catalogue-bubble]');
    expect(img?.getAttribute('src')).toBe('/stickers/catalogue/svg/fait-main/jeune-jpp.svg');
    await act(async () => {
      img?.dispatchEvent(new Event('error'));
      await settle();
    });
    expect(host.querySelector('[data-catalogue-bubble]')).toBeNull();
    expect(host.querySelector('img')?.getAttribute('src')).toContain('repli.png');
  });
});

describe('un sticker écrit se lit dans la langue du lecteur (#22995)', () => {
  test('un lecteur germanophone voit la variante allemande, le même gabarit voyageant pour tous', async () => {
    const avantSession = sessionStore.getState().session;
    const rendreSource = stubGlobal(apiDeps, 'source', 'gateway');
    sessionStore.setState({ session: { status: 'guest', sessionToken: 'anon', guest: { participantId: 'p', nickname: 'Lea', conversationId: 'c', link: 'l', mayWrite: true, language: 'de' }, expiresAt: Number.MAX_SAFE_INTEGER } });
    try {
      const host = await mounter.mount(<StickerArtwork sticker={{ templateId: 'cat.moqueurs.mdr-bd' }} picture={undefined} side={160} interactive={false} />);
      expect(host.querySelector('[data-catalogue-bubble]')?.getAttribute('src')).toBe('/stickers/catalogue/svg/moqueurs/de/mdr-bd.svg');
    } finally {
      mounter.unmountAll();
      sessionStore.setState({ session: avantSession });
      rendreSource();
    }
  });
});

describe('coller un sticker copié dans la feuille de stickers', () => {
  const fileDeps = {
    fetchText: async () => '<svg viewBox="0 0 10 10"></svg>',
    rasterize: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }),
  };
  const mountSheet = async (props: { readonly draft?: string; readonly onPick?: (picked: PickedSticker) => void }) => {
    globalThis.fetch = catalogueFetch;
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    await loadStickerPacksCatalog('fr');
    return mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <ComposerStickerSheet draft={props.draft ?? ''} onPick={props.onPick ?? (() => {})} onClose={() => {}} fileDeps={fileDeps} />
      </QueryClientProvider>,
    );
  };

  test('« Coller » un lien de sticker refait le sticker et l’envoie avec son gabarit et ses valeurs', async () => {
    const rendre = stubGlobal(navigator, 'clipboard', { readText: async () => 'meeshy-sticker:cat.fait-main.jeune-jpp?place=Dakar', read: async () => [] });
    const picked: PickedSticker[] = [];
    const host = await mountSheet({ onPick: (p) => picked.push(p) });
    await mounter.click(host.querySelector('[data-sticker-paste]'));
    for (let i = 0; i < 6 && picked.length === 0; i += 1) await act(settle);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.sticker).toEqual({ templateId: 'cat.fait-main.jeune-jpp', slots: { place: 'Dakar' } });
    expect(picked[0]?.file.type).toBe('image/png');
    rendre();
  });

  test('avec un message en cours, la feuille s’ouvre sur le catalogue qui en propose les stickers', async () => {
    const host = await mountSheet({ draft: 'jpp' });
    expect(host.querySelector('[data-sticker-tab="meeshy:catalogue"]')?.getAttribute('aria-selected')).toBe('true');
    for (let i = 0; i < 10 && host.querySelector('[data-catalogue-suggested]') === null; i += 1) await act(settle);
    expect(host.querySelector('[data-catalogue-suggested] [data-catalogue-sticker="fait-main.jeune-jpp"]')).not.toBeNull();
  });
});
