import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { MediaGrid } from '@/components/media-grid';
import { forgetGeometry, rememberGeometry } from '@/lib/media/pending-geometry';
import type { Attachment } from '@/lib/api/types';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { attachmentPreviewOf, pendingAttachmentOf } from './attachments';
import { releasePreviewUrl } from './attachment-preview-url';

/**
 * LA RANGÉE NE SAUTE PAS À L'ÉCHO (#25136) — la bulle optimiste porte les cotes
 * et le ThumbHash que la tuile du plateau a lus : son `aspect-ratio` est celui
 * que portera l'accusé du serveur.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  if (container === undefined) return;
  act(() => root.unmount());
  container.remove();
  container = undefined as unknown as HTMLDivElement;
});

const mountSolo = (item: Attachment): HTMLDivElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<MediaGrid items={[item]} frame="box" languages={['fr']} fallbackLanguage="fr" onOpen={() => {}} />);
  });
  return container;
};

const ratioOf = (el: HTMLElement): string => (el.querySelector('figure, [data-media-tile]') as HTMLElement).style.aspectRatio;

const file = (name: string, type: string): File => new File([new Uint8Array([1, 2, 3])], name, { type });

describe('attachmentPreviewOf — la forme de la pièce (#25136)', () => {
  test('image : width, height et thumbHash reportés depuis la tuile du plateau', () => {
    const pending = pendingAttachmentOf(file('p.jpg', 'image/jpeg'));
    rememberGeometry(pending.localId, { width: 1200, height: 800, thumbHash: 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw==' });
    const preview = attachmentPreviewOf(pending);
    expect([preview.width, preview.height, preview.thumbHash]).toEqual([1200, 800, 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw==']);
    releasePreviewUrl(pending.localId);
  });

  test('vidéo : width et height, aucun thumbHash', () => {
    const pending = pendingAttachmentOf(file('v.mp4', 'video/mp4'));
    rememberGeometry(pending.localId, { width: 1920, height: 1080 });
    const preview = attachmentPreviewOf(pending);
    expect([preview.width, preview.height]).toEqual([1920, 1080]);
    expect(preview.thumbHash).toBeUndefined();
    releasePreviewUrl(pending.localId);
  });

  test('forme inconnue : aucune clé inventée (le repli reste celui du rendu)', () => {
    const pending = pendingAttachmentOf(file('q.jpg', 'image/jpeg'));
    const preview = attachmentPreviewOf(pending);
    expect('width' in preview && preview.width !== undefined).toBe(false);
    expect(preview.thumbHash).toBeUndefined();
    releasePreviewUrl(pending.localId);
  });

  test('l’image : l’aspect-ratio de la rangée est le MÊME avant et après l’écho', () => {
    const pending = pendingAttachmentOf(file('p.jpg', 'image/jpeg'));
    rememberGeometry(pending.localId, { width: 1200, height: 800 });
    const optimistic = attachmentPreviewOf(pending);
    const before = ratioOf(mountSolo(optimistic));
    act(() => root.unmount());
    container.remove();
    const echoed: Attachment = { ...optimistic, id: 'att-server-1', fileUrl: 'https://gate.meeshy.me/2026/12/u/p.webp', width: 1200, height: 800 };
    const after = ratioOf(mountSolo(echoed));
    expect(before).toBe('1200 / 800');
    expect(after).toBe(before);
    releasePreviewUrl(pending.localId);
    forgetGeometry(pending.localId);
  });

  test('la vidéo : le gabarit de la tuile est le même avant et après l’écho', () => {
    const pending = pendingAttachmentOf(file('v.mp4', 'video/mp4'));
    rememberGeometry(pending.localId, { width: 1080, height: 1920 });
    const optimistic = attachmentPreviewOf(pending);
    const el = mountSolo(optimistic);
    const before = (el.querySelector('[data-media-tile]') as HTMLElement).getAttribute('style');
    act(() => root.unmount());
    container.remove();
    const after = (mountSolo({ ...optimistic, id: 'att-server-2', fileUrl: 'https://gate.meeshy.me/2026/12/u/v.mp4' }).querySelector('[data-media-tile]') as HTMLElement).getAttribute('style');
    expect(after).toBe(before);
    releasePreviewUrl(pending.localId);
  });
});
