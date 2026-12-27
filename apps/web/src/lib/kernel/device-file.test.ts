import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { portraitShown } from './device-file';

beforeAll(() => ensureHappyDomRegistered());
afterAll(() => releaseHappyDomIfRegistered());

type Fake = { src: string | null; crossOrigin: string | null };

/** Un navigateur dont les images déjà peintes se rendent tout de suite ; les autres se demanderaient au tour suivant. */
function browser(painted: readonly string[], toBlob: (done: (blob: Blob | null) => void) => void = (done) => done(new Blob([new Uint8Array([255, 216, 255])]))) {
  const images: Fake[] = [];
  const drawn: number[][] = [];
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (_: unknown, ...box: number[]) => void drawn.push(box) }), toBlob };
  const making = stubGlobal(document, 'createElement', () => canvas);
  const image = stubGlobal(
    globalThis,
    'Image',
    class {
      src: string | null = null;
      crossOrigin: string | null = null;
      constructor() {
        images.push(this);
      }
      get complete() {
        return this.src !== null && painted.includes(this.src);
      }
      get naturalWidth() {
        return this.complete ? 640 : 0;
      }
      get naturalHeight() {
        return this.complete ? 480 : 0;
      }
      removeAttribute() {
        this.src = null;
      }
    },
  );
  const restore = (): void => {
    making();
    image();
  };
  return { images, drawn, restore };
}

let current: ReturnType<typeof browser> | null = null;
afterEach(() => {
  current?.restore();
  current = null;
});

const SHOWN = 'https://cdn.exemple.fr/awa.jpg';

describe('le visage que l’écran montre déjà (#26550)', () => {
  test('il se copie en petit, 96 px au plus', async () => {
    current = browser([SHOWN]);
    expect(await portraitShown(SHOWN)).toEqual(new Uint8Array([255, 216, 255]));
    expect(current.drawn).toEqual([[0, 0, 96, 72]]);
  });

  test('pas encore chargé, il ne se demande jamais au réseau pour la copie', async () => {
    current = browser([]);
    const asked = portraitShown(SHOWN);
    expect(current.images.map(({ src }) => src)).toEqual([null]);
    expect(await asked).toBeUndefined();
  });

  test('une image que le navigateur refuse de recopier ne bloque rien', async () => {
    current = browser([SHOWN], () => {
      throw new Error('tainted');
    });
    expect(await portraitShown(SHOWN)).toBeUndefined();
  });
});
