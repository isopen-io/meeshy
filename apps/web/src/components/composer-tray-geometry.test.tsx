import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { geometryOf } from '@/lib/media/pending-geometry';
import { releasePreviewUrl } from '@/lib/send/attachment-preview-url';
import { pendingAttachmentOf, type PendingAttachment } from '@/lib/send/attachments';

import ComposerTray from './composer-tray';

/**
 * LA TUILE DU PLATEAU REPORTE CE QU'ELLE SAIT (#25136) — elle décode déjà
 * l'image et lit déjà les métadonnées de la vidéo : la bulle optimiste les
 * relit au lieu de décoder une seconde fois.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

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

let container: HTMLDivElement;
let root: Root;
let pending: PendingAttachment;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  releasePreviewUrl(pending.localId);
});

function mountTray(file: File): HTMLDivElement {
  pending = pendingAttachmentOf(file);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<ComposerTray variant="above" pending={[pending]} onRemove={() => undefined} onReplace={() => undefined} notice={null} place={null} onRemovePlace={() => undefined} />);
  });
  return container;
}

const withSize = (element: Element, sizes: Record<string, number>): void => {
  Object.entries(sizes).forEach(([key, value]) => Object.defineProperty(element, key, { value, configurable: true }));
};

describe('PreviewTile — la forme reportée', () => {
  test('l’image chargée dépose ses cotes naturelles', () => {
    const el = mountTray(new File([new Uint8Array(8)], 'p.jpg', { type: 'image/jpeg' }));
    const img = el.querySelector('[data-pending-tile] img')!;
    withSize(img, { naturalWidth: 1200, naturalHeight: 800 });
    act(() => {
      img.dispatchEvent(new Event('load'));
    });
    expect(geometryOf(pending.localId)).toMatchObject({ width: 1200, height: 800 });
  });

  test('la vidéo aux métadonnées lues dépose ses cotes', () => {
    const el = mountTray(new File([new Uint8Array(8)], 'v.mp4', { type: 'video/mp4' }));
    const video = el.querySelector('[data-pending-tile] video')!;
    withSize(video, { videoWidth: 1080, videoHeight: 1920 });
    act(() => {
      video.dispatchEvent(new Event('loadedmetadata'));
    });
    expect(geometryOf(pending.localId)).toEqual({ width: 1080, height: 1920 });
  });
});
