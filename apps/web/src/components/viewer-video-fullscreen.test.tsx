import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { dropCarriedAudio } from '@/lib/view/audio-carry';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import type { MediaCarrier } from '@/lib/view/media';

import MediaViewer from './media-viewer';

const photo = (id: string): Attachment =>
  ({
    id,
    messageId: `m-${id}`,
    fileName: `${id}.jpg`,
    originalName: `${id}.jpg`,
    mimeType: 'image/jpeg',
    fileSize: 4096,
    fileUrl: `/uploads/${id}.jpg`,
    width: 800,
    height: 600,
    uploadedBy: 'u',
    isAnonymous: false,
    isViewOnce: false,
    isBlurred: false,
    createdAt: '2026-09-20T10:00:00.000Z',
  }) as unknown as Attachment;

const clip = (id: string): Attachment =>
  ({ ...photo(id), fileName: `${id}.mp4`, mimeType: 'video/mp4', fileUrl: `/uploads/${id}.mp4`, width: 1920, height: 1080, duration: 42_000 }) as unknown as Attachment;

const carrier: MediaCarrier = {
  sender: { displayName: 'Nour Haddad', avatarUrl: null },
  sentAt: '2026-09-20T10:13:00.000Z',
  caption: { text: 'Le port', language: 'fr', translated: false },
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;
let restorePlayback: () => void = () => {};
const cues: HapticCue[] = [];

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

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  dropCarriedAudio();
  restorePlayback();
  installHapticsDriver(null);
  cues.length = 0;
  document.dir = '';
});

async function mount(items: readonly Attachment[]): Promise<HTMLElement> {
  const { play, pause } = HTMLMediaElement.prototype;
  HTMLMediaElement.prototype.play = function stubbedPlay(this: HTMLMediaElement) {
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function stubbedPause(this: HTMLMediaElement) {
    this.dispatchEvent(new Event('pause'));
  };
  restorePlayback = () => {
    HTMLMediaElement.prototype.play = play;
    HTMLMediaElement.prototype.pause = pause;
  };
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<MediaViewer items={items} startIndex={0} onClose={() => {}} languages={['fr']} fallbackLanguage="fr" carrier={carrier} />);
  });
  await act(async () => {
    await import('./viewer-video-page');
    await import('./media-transport');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return document.body.querySelector<HTMLElement>('[data-media-viewer]')!;
}

const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const frameOf = (dialog: HTMLElement): HTMLElement => dialog.querySelector<HTMLElement>('.media-viewer-track-frame')!;
const videoOf = (dialog: HTMLElement): HTMLVideoElement => dialog.querySelector<HTMLVideoElement>('[data-viewer-page]:not([inert]) video')!;
const centerOf = (dialog: HTMLElement): HTMLElement => dialog.querySelector<HTMLElement>('[data-viewer-center-toggle]')!;
const topBar = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[data-viewer-top-bar]')!;
const pointer = (type: string, x = 100, y = 100) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true });
const fire = (el: Element, event: Event) => act(() => void el.dispatchEvent(event));
const click = (el: Element) => fire(el, new MouseEvent('click', { bubbles: true }));
const playing = (dialog: HTMLElement): boolean => centerOf(dialog).getAttribute('aria-label') === 'Pause';

describe('La page vidéo — appui long', () => {
  test("l'appui long met la vidéo en pause et le dit par la pastille, seule au centre", async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    expect(playing(dialog)).toBe(true);
    fire(frameOf(dialog), pointer('pointerdown'));
    await wait(560);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('hidden');
    expect(playing(dialog)).toBe(false);
    const badge = dialog.querySelector<HTMLElement>('[data-viewer-paused-badge]');
    expect(badge).not.toBeNull();
    expect(badge!.className).not.toContain('bg-scrim');
    expect(centerOf(dialog).getAttribute('data-effaced')).toBe('true');
  });

  test('le tap qui ramène le plateau ne relance pas la lecture tout seul', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    const frame = frameOf(dialog);
    fire(frame, pointer('pointerdown'));
    await wait(560);
    fire(frame, pointer('pointerup'));
    fire(frame, pointer('pointerdown'));
    fire(frame, pointer('pointerup'));
    click(frame);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('shown');
    expect(playing(dialog)).toBe(false);
    expect(centerOf(dialog).getAttribute('data-effaced')).toBe('false');
  });
});

export { videoOf };
