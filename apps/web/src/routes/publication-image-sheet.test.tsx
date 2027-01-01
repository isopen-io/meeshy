import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { MessageCardInput } from '@/lib/export/message-card-layout';
import type { MessageCardMediaItem } from '@/lib/export/message-card-subject';
import type { PublicationImageRequest } from '@/lib/export/publication-image-store';
import type { RenderedSceneFile } from '@/lib/export/scene/scene-export-browser';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadExportCardCatalog } from '@/lib/i18n-export-card-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import PublicationImageSheet, { type PublicationSheetPorts } from './publication-image-sheet';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadExportCardCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const SCENE = {
  key: 'post:p1',
  fileStem: 'reel-p1',
  document: { v: 3, scenes: [{ id: 's1', objects: [] }] },
  carrier: { postId: 'p1', media: [] },
  watermark: null,
} as const satisfies PublicationImageRequest['scene'];

const requestOf = (scene: PublicationImageRequest['scene']): PublicationImageRequest => ({
  key: 'post:p1',
  subject: { quoted: null, reply: { author: 'Awa', text: 'Mon réel', handle: 'awa' }, sentAt: new Date('2026-11-05T10:00:00Z'), quotedAt: null, media: [] },
  scene,
});

/** Une demande portant le contexte audio né dans le geste (#16436) — champ à venir sur `PublicationImageRequest`. */
const requestWithAudio = (scene: PublicationImageRequest['scene'], audioContext: AudioContext): PublicationImageRequest => ({
  ...requestOf(scene),
  audioContext,
} as PublicationImageRequest & { readonly audioContext: AudioContext });

const fakeAudioContext = (): AudioContext => ({ close: async () => undefined, resume: async () => undefined }) as unknown as AudioContext;

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const mountSheet = async (
  request: PublicationImageRequest,
  render: (scene: PublicationImageRequest['scene'], signal: AbortSignal, audioContext: AudioContext | null) => Promise<RenderedSceneFile | null>,
) => {
  const painted: MessageCardInput[] = [];
  const loaded: (readonly MessageCardMediaItem[])[] = [];
  const delivered: string[] = [];
  const announced: string[] = [];
  const renderedWith: (AudioContext | null | undefined)[] = [];
  const ports: PublicationSheetPorts = {
    paint: async (input) => {
      painted.push(input);
      return { blob: new Blob(['card'], { type: 'image/png' }), truncated: false, width: 1080, height: 1080, regions: [] };
    },
    thumbnail: async () => new Blob(['t']),
    loadSources: async (items) => {
      loaded.push(items);
      return { sources: items.map(() => null), failed: [], dispose: () => undefined };
    },
    deliver: async (_blob, fileName) => {
      delivered.push(fileName);
      return 'gallery';
    },
    createObjectURL: () => 'blob:card',
    revokeObjectURL: () => undefined,
  };
  const host = await mounter.mount(
    <PublicationImageSheet
      request={request}
      handle="moi"
      onClose={() => undefined}
      announce={(message) => void announced.push(message)}
      ports={ports}
      renderScene={(scene, signal, audioContext) => {
        renderedWith.push(audioContext);
        return render(scene, signal, audioContext ?? null);
      }}
      createObjectURL={() => 'blob:scene-render'}
      revokeObjectURL={() => undefined}
    />,
  );
  await mounter.settle();
  return { host, painted, loaded, delivered, announced, renderedWith };
};

describe('PublicationImageSheet — « Imager » une publication dans l’atelier de carte (#16393)', () => {
  test('une œuvre composée ouvre l’atelier TOUT DE SUITE, en préparation : un envoi est retenu et part avec son rendu', async () => {
    const pending = deferred<RenderedSceneFile | null>();
    const { painted, delivered } = await mountSheet(requestOf(SCENE), () => pending.promise);
    expect(painted.at(-1)?.reply.text).toBe('Mon réel');
    expect(document.body.textContent).toContain('Chargement des médias');
    await mounter.click(document.querySelector('[data-export-save]'));
    await mounter.settle();
    expect(delivered.length).toBe(0);
    pending.resolve({ blob: new Blob(['v'], { type: 'video/webm' }), mimeType: 'video/webm' });
    for (let turn = 0; turn < 6; turn += 1) await mounter.settle();
    expect(painted.at(-1)?.media?.length).toBe(1);
    expect(delivered.length).toBe(1);
  });

  test('une œuvre composée arrive avec son RENDU comme média de la carte, en tête', async () => {
    const { loaded, painted } = await mountSheet(requestOf(SCENE), async () => ({ blob: new Blob(['v'], { type: 'video/webm' }), mimeType: 'video/webm' }));
    await mounter.settle();
    const items = loaded.at(-1) ?? [];
    expect(items.map((item) => [item.id, item.url, item.card.kind, item.hero])).toEqual([['scene-post:p1', 'blob:scene-render', 'video', undefined]]);
    expect(painted.at(-1)?.media?.length).toBe(1);
    await mounter.click(document.querySelector('[data-export-section="media"]'));
    await mounter.click(document.querySelector('[data-export-media-layout="backdrop"]'));
    await mounter.settle();
    expect([painted.at(-1)?.mediaLayout, painted.at(-1)?.heroMedia]).toEqual(['backdrop', null]);
    expect(document.querySelector('[data-export-output="video"]')).not.toBeNull();
  });

  test('un post simple s’ouvre prêt, sans rendu de scène', async () => {
    let renders = 0;
    await mountSheet(requestOf(null), async () => {
      renders += 1;
      return null;
    });
    expect(renders).toBe(0);
    expect(document.querySelector<HTMLButtonElement>('[data-export-save]')?.getAttribute('aria-disabled')).toBeNull();
  });

  test('un rendu impossible se DIT, la carte reste celle du texte', async () => {
    const { announced } = await mountSheet(requestOf(SCENE), async () => null);
    await mounter.settle();
    expect(announced).toContain('Impossible de créer l’image');
  });

  test('le contexte audio né dans le geste est remis tel quel au rendu de la scène (#16436)', async () => {
    const audioContext = fakeAudioContext();
    const { renderedWith } = await mountSheet(requestWithAudio(SCENE, audioContext), async () => ({ blob: new Blob(['v'], { type: 'video/webm' }), mimeType: 'video/webm' }));
    await mounter.settle();
    expect(renderedWith).toHaveLength(1);
    expect(renderedWith[0]).toBe(audioContext);
  });

  test('sans contexte né dans le geste, le rendu reçoit null : la vidéo sort muette mais livrée (#16436)', async () => {
    const { renderedWith } = await mountSheet(requestOf(SCENE), async () => ({ blob: new Blob(['v'], { type: 'video/webm' }), mimeType: 'video/webm' }));
    await mounter.settle();
    expect(renderedWith).toEqual([null]);
  });
});
