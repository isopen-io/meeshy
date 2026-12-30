import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useImagesInFlight, type ImageFlight, type ImagesInFlight } from './use-images-in-flight';

/**
 * #26812 — UNE PHOTO QUI PART SE VOIT AU MOMENT DU CHOIX : l'écran sait qu'elle
 * est en vol avant que son aperçu soit lisible, puis montre l'aperçu, puis la
 * part montée. Un aperçu impossible (HEIC) laisse l'image servie sous le voile.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, settle, unmountAll } = createActMounter();
const original = URL.revokeObjectURL;
let revoked: string[] = [];

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  URL.revokeObjectURL = original;
  revoked = [];
});

type Kind = 'avatar' | 'banner';

async function bench({ isReal = false }: { readonly isReal?: boolean } = {}) {
  URL.revokeObjectURL = (url) => void revoked.push(url);
  const previews: ((url: string | null) => void)[] = [];
  const seen: { images: ImagesInFlight<Kind>; start: (kind: Kind, file: Blob) => ImageFlight } = { images: {}, start: () => ({ report: () => undefined, land: () => undefined }) };
  const preview = () => new Promise<string | null>((resolve) => previews.push(resolve));
  function Host() {
    const { images, start } = useImagesInFlight<Kind>(isReal ? undefined : preview);
    seen.images = images;
    seen.start = start;
    return null;
  }
  await mount(<Host />);
  const start = (kind: Kind): ImageFlight => {
    let flight: ImageFlight | null = null;
    act(() => {
      flight = seen.start(kind, new Blob(['x']));
    });
    if (flight === null) throw new Error('vol absent');
    return flight;
  };
  const resolvePreview = (at: number, url: string | null) => act(async () => previews[at]?.(url));
  return { seen, start, resolvePreview };
}

describe('une image en vol', () => {
  test('elle est là dès le choix, sans aperçu ni part ; puis son aperçu ; puis sa montée ; puis plus rien', async () => {
    const { seen, start, resolvePreview } = await bench();
    const flight = start('avatar');
    expect(seen.images).toEqual({ avatar: { preview: null, progress: null } });
    await resolvePreview(0, 'blob:a');
    expect(seen.images.avatar?.preview).toBe('blob:a');
    act(() => flight.report(0.4));
    expect(seen.images.avatar).toEqual({ preview: 'blob:a', progress: 0.4 });
    act(() => flight.land());
    expect(seen.images).toEqual({});
    expect(revoked).toEqual(['blob:a']);
  });

  test('un aperçu impossible laisse l’image en vol, sans adresse', async () => {
    const { seen, start, resolvePreview } = await bench();
    start('banner');
    await resolvePreview(0, null);
    expect(seen.images).toEqual({ banner: { preview: null, progress: null } });
  });

  test('choisir une autre image remplace la première : sa montée et son aperçu tardifs ne s’affichent pas', async () => {
    const { seen, start, resolvePreview } = await bench();
    const first = start('avatar');
    start('avatar');
    await resolvePreview(1, 'blob:b');
    await resolvePreview(0, 'blob:a');
    act(() => first.report(0.9));
    act(() => first.land());
    expect(seen.images.avatar).toEqual({ preview: 'blob:b', progress: null });
    expect(revoked).toEqual(['blob:a']);
  });

  test('l’écran quitté rend les adresses qu’il tenait', async () => {
    const { start, resolvePreview } = await bench();
    start('avatar');
    await resolvePreview(0, 'blob:a');
    unmountAll();
    expect(revoked).toEqual(['blob:a']);
  });

  test('#26814 — l’aperçu attend d’être décodé : l’image en place ne cède pas à une case blanche', async () => {
    const decoding: { readonly src: string; readonly done: () => void }[] = [];
    const rendre = stubGlobal(window.Image.prototype, 'decode', function (this: HTMLImageElement) {
      return new Promise<void>((done) => decoding.push({ src: this.src, done }));
    });
    try {
      const { seen, start } = await bench({ isReal: true });
      start('avatar');
      await settle();
      expect(seen.images).toEqual({ avatar: { preview: null, progress: null } });
      expect(decoding).toHaveLength(1);
      await act(async () => decoding[0]?.done());
      expect(seen.images.avatar?.preview).toBe(decoding[0]?.src ?? '');
      expect(seen.images.avatar?.preview?.startsWith('blob:')).toBe(true);
    } finally {
      rendre();
    }
  });
});
