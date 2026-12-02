import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { CameraEngine } from '@/lib/stories/studio-camera-engine';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StudioCamera, type StudioCameraIntent } from './story-compose-camera';

/**
 * LA CAMÉRA FILME EN SEGMENTS (#10312, jumelle web de #10310) — chaque film
 * arrêté s'accumule ; la puce dit « 3 », le lecteur d'écran « 3 segments » ;
 * « Poser dans la scène » assemble, « Retirer le dernier segment » le jette.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

function fakeEngine() {
  const journal: string[] = [];
  const stream = new MediaStream();
  let films = 0;
  const engine: CameraEngine = {
    open: async () => ({ ok: true, stream, torch: false, zoom: { mode: 'preview', min: 1, max: 1, step: 0 } }),
    live: async () => undefined,
    lit: async () => undefined,
    setTorch: async () => undefined,
    photo: async () => {
      journal.push('photo');
      return new File(['jpg'], 'photo.jpg', { type: 'image/jpeg' });
    },
    setZoom: async () => undefined,
    startRecording: () => {
      journal.push('record');
    },
    stopRecording: async () => {
      films += 1;
      journal.push('stop');
      return new File([`film-${films}`], `film-${films}.webm`, { type: 'video/webm' });
    },
    release: () => {
      journal.push('release');
    },
    maxBrightness: async () => null,
  };
  return { engine, journal };
}

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function camera({
  engine,
  kind = 'REEL',
  intent = 'manual',
  lang = 'fr',
  taken,
  assemble,
}: {
  readonly engine: CameraEngine;
  readonly kind?: 'STORY' | 'REEL';
  readonly intent?: StudioCameraIntent;
  readonly lang?: 'fr' | 'en';
  readonly taken: File[];
  readonly assemble?: (files: readonly File[]) => Promise<File | null>;
}) {
  return (
    <StudioCamera
      lang={lang}
      kind={kind}
      intent={intent}
      holding={false}
      flash={false}
      onFlash={() => undefined}
      engine={engine}
      {...(assemble !== undefined ? { assemble } : {})}
      onTake={(file) => taken.push(file)}
      onClose={() => undefined}
    />
  );
}

const shutter = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-story-camera-shutter]');
const counter = (host: ParentNode) => host.querySelector<HTMLElement>('[data-story-camera-segments]');
const validate = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-story-camera-validate]');
const dropLast = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-story-camera-drop-segment]');

async function film(host: ParentNode) {
  await act(async () => shutter(host)?.click());
  await settle();
  await act(async () => shutter(host)?.click());
  await settle();
}

describe('StudioCamera — les prises successives s’accumulent en segments', () => {
  test('arrêter un film ne pose rien : le viseur reste, le segment attend', async () => {
    const { engine, journal } = fakeEngine();
    const taken: File[] = [];
    const host = await mounter.mount(camera({ engine, taken }));
    await settle();
    await film(host);
    expect(taken).toEqual([]);
    expect(journal).not.toContain('release');
    expect(counter(host)?.textContent).toBe('1');
    expect(counter(host)?.getAttribute('aria-label')).toBe('1 segment');
  });

  test('deux posés et un troisième en cours : la puce dit « 3 », le lecteur d’écran « 3 segments »', async () => {
    const { engine } = fakeEngine();
    const taken: File[] = [];
    const host = await mounter.mount(camera({ engine, taken }));
    await settle();
    await film(host);
    await film(host);
    await act(async () => shutter(host)?.click());
    await settle();
    expect(counter(host)?.textContent).toBe('3');
    expect(counter(host)?.getAttribute('aria-label')).toBe('3 segments');
  });

  test('le compte se dit dans la langue de l’interface', async () => {
    await loadInterfaceCatalog('en');
    const { engine } = fakeEngine();
    const taken: File[] = [];
    const host = await mounter.mount(camera({ engine, taken, lang: 'en' }));
    await settle();
    await film(host);
    await film(host);
    expect(counter(host)?.getAttribute('aria-label')).toBe('2 segments');
  });

  test('sans segment, ni puce, ni « Poser », ni « Retirer »', async () => {
    const { engine } = fakeEngine();
    const host = await mounter.mount(camera({ engine, taken: [] }));
    await settle();
    expect(counter(host)).toBeNull();
    expect(validate(host)).toBeNull();
    expect(dropLast(host)).toBeNull();
  });

  test('segments en attente : toucher le déclencheur d’une story filme un segment de plus, jamais une photo', async () => {
    const { engine, journal } = fakeEngine();
    const taken: File[] = [];
    const host = await mounter.mount(camera({ engine, taken, kind: 'STORY', intent: 'film' }));
    await settle();
    await film(host);
    await mounter.rerender(host, camera({ engine, taken, kind: 'STORY', intent: 'manual' }));
    await settle();
    expect(shutter(host)?.getAttribute('aria-label')).toBe('Démarrer l’enregistrement');
    await film(host);
    expect(journal).not.toContain('photo');
    expect(counter(host)?.textContent).toBe('2');
  });
});

describe('StudioCamera — poser et retirer', () => {
  test('un segment unique EST le fichier : poser le rend tel quel, sans assemblage', async () => {
    const { engine, journal } = fakeEngine();
    const taken: File[] = [];
    const assembled: (readonly File[])[] = [];
    const host = await mounter.mount(
      camera({ engine, taken, assemble: async (files) => {
        assembled.push(files);
        return null;
      } }),
    );
    await settle();
    await film(host);
    expect(validate(host)?.getAttribute('aria-label')).toBe('Poser dans la scène');
    await act(async () => validate(host)?.click());
    await settle();
    expect(assembled).toEqual([]);
    expect(taken.map((file) => file.name)).toEqual(['film-1.webm']);
    expect(journal).toContain('release');
  });

  test('poser deux segments les assemble, dans l’ordre, en UN fichier', async () => {
    const { engine } = fakeEngine();
    const taken: File[] = [];
    const assembled: string[][] = [];
    const host = await mounter.mount(
      camera({ engine, taken, assemble: async (files) => {
        assembled.push(files.map((file) => file.name));
        return new File(['joined'], 'joined.webm', { type: 'video/webm' });
      } }),
    );
    await settle();
    await film(host);
    await film(host);
    await act(async () => validate(host)?.click());
    await settle();
    expect(assembled).toEqual([['film-1.webm', 'film-2.webm']]);
    expect(taken.map((file) => file.name)).toEqual(['joined.webm']);
  });

  test('un assemblage manqué pose le dernier segment plutôt que de perdre la prise', async () => {
    const { engine } = fakeEngine();
    const taken: File[] = [];
    const host = await mounter.mount(camera({ engine, taken, assemble: async () => null }));
    await settle();
    await film(host);
    await film(host);
    await act(async () => validate(host)?.click());
    await settle();
    expect(taken.map((file) => file.name)).toEqual(['film-2.webm']);
  });

  test('retirer le dernier segment le jette ; au dernier retiré, la puce disparaît', async () => {
    const { engine } = fakeEngine();
    const taken: File[] = [];
    const assembled: string[][] = [];
    const host = await mounter.mount(
      camera({ engine, taken, assemble: async (files) => {
        assembled.push(files.map((file) => file.name));
        return files[0] ?? null;
      } }),
    );
    await settle();
    await film(host);
    await film(host);
    expect(dropLast(host)?.getAttribute('aria-label')).toBe('Retirer le dernier segment');
    await act(async () => dropLast(host)?.click());
    await settle();
    expect(counter(host)?.textContent).toBe('1');
    await act(async () => dropLast(host)?.click());
    await settle();
    expect(counter(host)).toBeNull();
    expect(taken).toEqual([]);
    expect(assembled).toEqual([]);
  });
});
