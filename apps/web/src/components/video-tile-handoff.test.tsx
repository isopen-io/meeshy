import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import { previewUrlCacheSizeForTests, previewUrlFor, resetPreviewUrlCacheForTests } from '@/lib/send/attachment-preview-url';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MediaGrid } from './media-grid';

/**
 * LA FIN DE L'ENVOI NE TOUCHE PAS LA VIDÉO (#25951) — à l'écho, la pièce passe
 * de `pending-N` / `blob:` à l'id et à l'adresse du serveur. Le lecteur, son
 * image et sa lecture restent ; l'adresse servie n'est lue qu'au remontage.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const SERVED = 'https://gate.meeshy.me/api/v1/attachments/file/clip.mp4';

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
beforeEach(() => resetPreviewUrlCacheForTests());
afterEach(() => {
  mounter.unmountAll();
  resetPreviewUrlCacheForTests();
});

const pendingVideo = (localId: string): Attachment => ({
  ...attachmentDefaults,
  id: localId,
  messageId: '',
  fileName: 'clip.mp4',
  originalName: 'clip.mp4',
  mimeType: 'video/mp4',
  fileSize: 4_000_000,
  fileUrl: previewUrlFor(localId, new File(['clip'], 'clip.mp4', { type: 'video/mp4' })),
  uploadedBy: '',
  createdAt: '2026-12-22T10:00:00.000Z',
});

const echoed = (pending: Attachment, id: string): Attachment => ({
  ...pending,
  id,
  messageId: 'm-1',
  fileUrl: SERVED,
  thumbnailUrl: 'https://gate.meeshy.me/api/v1/attachments/file/clip-thumb.jpg',
  duration: 7_000,
});

const grid = (items: readonly Attachment[]) => <MediaGrid items={items} frame="box" languages={['fr']} fallbackLanguage="fr" onOpen={() => {}} />;

const stub = (element: HTMLVideoElement): { pauses: number } => {
  const calls = { pauses: 0 };
  element.play = () => {
    element.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  element.pause = () => {
    calls.pauses += 1;
    element.dispatchEvent(new Event('pause'));
  };
  return calls;
};

const videoIn = (host: HTMLElement): HTMLVideoElement => host.querySelector('video')!;
const statusIn = (host: HTMLElement): string | null => host.querySelector('[data-video-status]')!.getAttribute('data-video-status');
const play = (host: HTMLElement): Promise<void> =>
  act(async () => {
    host.querySelector<HTMLButtonElement>('[data-video-control="play-pause"]')!.click();
    await Promise.resolve();
  });

describe('la fin de l’envoi ne change pas le rendu de la vidéo (#25951)', () => {
  test('en lecture : même élément, même source, aucune affiche posée, la lecture continue', async () => {
    const pending = pendingVideo('pending-1');
    const host = await mounter.mount(grid([pending]));
    const before = videoIn(host);
    const source = before.getAttribute('src');
    const calls = stub(before);
    await play(host);
    expect(statusIn(host)).toBe('playing');

    await mounter.rerender(host, grid([echoed(pending, 'att-1')]));

    expect(videoIn(host)).toBe(before);
    expect(before.getAttribute('src')).toBe(source);
    expect(before.hasAttribute('poster')).toBe(false);
    expect(calls.pauses).toBe(0);
    expect(statusIn(host)).toBe('playing');
    expect(host.querySelector('[data-video-status]')!.getAttribute('data-attachment')).toBe('att-1');
  });

  test('au repos, et dans une grille : le même élément garde l’aperçu local', async () => {
    const pieces = [pendingVideo('pending-1'), pendingVideo('pending-2')];
    const host = await mounter.mount(grid(pieces));
    const before = [...host.querySelectorAll('video')];
    const sources = before.map((video) => video.getAttribute('src'));

    await mounter.rerender(host, grid([echoed(pieces[0]!, 'att-1'), echoed(pieces[1]!, 'att-2')]));

    const after = [...host.querySelectorAll('video')];
    expect(after.map((video, index) => video === before[index])).toEqual([true, true]);
    expect(after.map((video) => video.getAttribute('src'))).toEqual(sources);
  });

  test('l’aperçu est rendu à la mémoire au démontage, jamais avant ; remontée, la tuile lit l’adresse servie', async () => {
    const pending = pendingVideo('pending-1');
    const host = await mounter.mount(grid([pending]));
    await mounter.rerender(host, grid([echoed(pending, 'att-1')]));
    expect(videoIn(host).getAttribute('src')).toMatch(/^blob:/);
    expect(previewUrlCacheSizeForTests()).toBe(1);

    mounter.unmountAll();
    expect(previewUrlCacheSizeForTests()).toBe(0);

    const again = await mounter.mount(grid([echoed(pending, 'att-1')]));
    expect(videoIn(again).getAttribute('src')).toBe(SERVED);
  });

  test('un envoi qui n’a pas abouti garde son aperçu : le réessai en a besoin', async () => {
    await mounter.mount(grid([pendingVideo('pending-1')]));
    mounter.unmountAll();
    expect(previewUrlCacheSizeForTests()).toBe(1);
  });

  test('un aperçu que le navigateur ne sait pas lire cède à la version servie', async () => {
    const pending = pendingVideo('pending-1');
    const host = await mounter.mount(grid([pending]));
    Object.defineProperty(videoIn(host), 'error', { configurable: true, value: { code: 4 } });
    await mounter.rerender(host, grid([echoed(pending, 'att-1')]));
    expect(videoIn(host).getAttribute('src')).toBe(SERVED);
  });

  test('l’aperçu gardé qui échoue ensuite cède aussi', async () => {
    const pending = pendingVideo('pending-1');
    const host = await mounter.mount(grid([pending]));
    await mounter.rerender(host, grid([echoed(pending, 'att-1')]));
    await act(async () => {
      videoIn(host).dispatchEvent(new Event('error'));
    });
    expect(videoIn(host).getAttribute('src')).toBe(SERVED);
  });

  test('une AUTRE vidéo à la même place ne garde rien de la précédente', async () => {
    const pending = pendingVideo('pending-1');
    const host = await mounter.mount(grid([pending]));
    await mounter.rerender(host, grid([echoed(pending, 'att-1')]));
    await mounter.rerender(host, grid([{ ...echoed(pending, 'att-9'), fileUrl: 'https://gate.meeshy.me/autre.mp4' }]));
    expect(videoIn(host).getAttribute('src')).toBe('https://gate.meeshy.me/autre.mp4');
    expect(previewUrlCacheSizeForTests()).toBe(0);
  });
});
