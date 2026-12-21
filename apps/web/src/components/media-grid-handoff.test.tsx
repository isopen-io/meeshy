import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { Attachment } from '@/lib/api/types';
import { attachmentDefaults } from '@/lib/api/fixtures-base';
import { previewUrlFor } from '@/lib/send/attachment-preview-url';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MediaGrid } from './media-grid';

/**
 * LE PASSAGE `blob:` → URL SERVEUR NE RECHARGE PAS L'IMAGE (#25136) — l'`<img>`
 * garde l'aperçu local sous la servie tant que celle-ci n'est pas peinte ; le
 * `blob:` est révoqué ensuite, jamais avant, jamais si le chargement échoue.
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

const revoked: string[] = [];
const realRevoke = URL.revokeObjectURL;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  revoked.length = 0;
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  URL.revokeObjectURL = realRevoke;
});

const SERVED = 'https://gate.meeshy.me/2026/12/u/photo.webp';

const attachmentWith = (fileUrl: string, id: string): Attachment => ({
  ...attachmentDefaults,
  id,
  messageId: '',
  fileName: 'photo.jpg',
  originalName: 'photo.jpg',
  mimeType: 'image/jpeg',
  fileSize: 4_000,
  fileUrl,
  width: 1200,
  height: 800,
  uploadedBy: '',
  createdAt: '2026-12-20T10:00:00.000Z',
});

const render = (item: Attachment): void => {
  act(() => {
    root.render(<MediaGrid items={[item]} frame="box" languages={['fr']} fallbackLanguage="fr" onOpen={() => {}} />);
  });
};

const images = (): readonly HTMLImageElement[] => [...container.querySelectorAll<HTMLImageElement>('img[data-attachment-image], img[data-attachment-held]')];

const served = (): HTMLImageElement => images().find((img) => img.getAttribute('src')?.startsWith('http'))!;

const settle = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const blobFor = (localId: string): string => previewUrlFor(localId, new File([new Uint8Array([1])], 'photo.jpg', { type: 'image/jpeg' }));

describe('ImageTile — le relais blob → URL servie', () => {
  test('à l’écho, l’aperçu local reste monté sous l’image servie, et n’est pas révoqué', () => {
    const blob = blobFor('pending-t1');
    render(attachmentWith(blob, 'pending-t1'));
    expect(images().map((img) => img.getAttribute('src'))).toEqual([blob]);
    render(attachmentWith(SERVED, 'att-1'));
    const sources = images().map((img) => img.getAttribute('src') ?? '');
    expect(sources[0]).toBe(blob);
    expect(sources.length).toBe(2);
    expect(sources[1]).toContain('photo.webp');
    expect(revoked).toEqual([]);
  });

  test('l’image servie peinte : l’aperçu local part, et le blob est révoqué', async () => {
    const blob = blobFor('pending-t2');
    render(attachmentWith(blob, 'pending-t2'));
    render(attachmentWith(SERVED, 'att-2'));
    act(() => {
      served().dispatchEvent(new Event('load'));
    });
    await settle();
    const sources = images().map((img) => img.getAttribute('src') ?? '');
    expect(sources.length).toBe(1);
    expect(sources[0]).toContain('photo.webp');
    expect(revoked).toEqual([blob]);
  });

  test('l’image servie échoue : l’aperçu local reste, le blob n’est pas révoqué (un réessai peut en avoir besoin)', async () => {
    const blob = blobFor('pending-t3');
    render(attachmentWith(blob, 'pending-t3'));
    render(attachmentWith(SERVED, 'att-3'));
    act(() => {
      served().dispatchEvent(new Event('error'));
    });
    await settle();
    expect(images().some((img) => img.getAttribute('src') === blob)).toBe(true);
    expect(revoked).toEqual([]);
  });

  test('un démontage avant la peinture ne révoque rien', async () => {
    const blob = blobFor('pending-t4');
    render(attachmentWith(blob, 'pending-t4'));
    render(attachmentWith(SERVED, 'att-4'));
    act(() => root.unmount());
    root = createRoot(container);
    await settle();
    expect(revoked).toEqual([]);
  });

  test('une rangée montée directement sur l’URL servie ne monte aucun aperçu local', () => {
    render(attachmentWith(SERVED, 'att-5'));
    expect(images().length).toBe(1);
  });
});

describe('GridCellImage — le même relais dans une grille', () => {
  test('la case garde le blob sous l’image servie, puis le révoque à la peinture', async () => {
    const blobA = blobFor('pending-t5');
    const blobB = blobFor('pending-t6');
    const grid = (a: Attachment, b: Attachment) =>
      act(() => {
        root.render(<MediaGrid items={[a, b]} frame="box" languages={['fr']} fallbackLanguage="fr" onOpen={() => {}} />);
      });
    grid(attachmentWith(blobA, 'pending-t5'), attachmentWith(blobB, 'pending-t6'));
    grid(attachmentWith(SERVED, 'att-6'), attachmentWith(blobB, 'pending-t6'));
    expect(images().filter((img) => img.getAttribute('src') === blobA).length).toBe(1);
    act(() => {
      served().dispatchEvent(new Event('load'));
    });
    await settle();
    expect(images().some((img) => img.getAttribute('src') === blobA)).toBe(false);
    expect(revoked).toEqual([blobA]);
  });
});
