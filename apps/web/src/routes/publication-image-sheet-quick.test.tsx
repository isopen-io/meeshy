import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { INITIAL_MESSAGE_CARD_FORMAT, MESSAGE_CARD_FORMAT_KEY } from '@/lib/export/message-card-format';
import type { PublicationImageRequest } from '@/lib/export/publication-image-store';
import type { RenderedSceneFile } from '@/lib/export/scene/scene-export-browser';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadExportCardCatalog } from '@/lib/i18n-export-card-catalog';
import type { SafeStorage } from '@/lib/storage';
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

const requestOf = (params: { readonly quick: boolean; readonly scene: PublicationImageRequest['scene'] }): PublicationImageRequest => ({
  key: 'post:p1',
  subject: { quoted: null, reply: { author: 'Awa', text: 'Mon post', handle: 'awa' }, sentAt: new Date('2026-11-05T10:00:00Z'), quotedAt: null, media: [] },
  scene: params.scene,
  quick: params.quick,
});

const withDefault: SafeStorage = {
  getItem: (key) => (key === MESSAGE_CARD_FORMAT_KEY ? JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT) : null),
  setItem: () => undefined,
  removeItem: () => undefined,
};

const mountSheet = async (request: PublicationImageRequest, render: () => Promise<RenderedSceneFile | null> = async () => null) => {
  const delivered: string[] = [];
  const announced: string[] = [];
  let closed = 0;
  const ports: PublicationSheetPorts = {
    paint: async () => ({ blob: new Blob(['card'], { type: 'image/png' }), truncated: false, width: 1080, height: 1080, regions: [] }),
    thumbnail: async () => new Blob(['t']),
    loadSources: async (items) => ({ sources: items.map(() => null), failed: [], dispose: () => undefined }),
    deliver: async (_blob, _fileName, intent) => {
      delivered.push(intent);
      return 'gallery';
    },
    storage: withDefault,
    createObjectURL: () => 'blob:card',
    revokeObjectURL: () => undefined,
  };
  await mounter.mount(
    <PublicationImageSheet
      request={request}
      handle="moi"
      onClose={() => {
        closed += 1;
      }}
      announce={(message) => void announced.push(message)}
      ports={ports}
      renderScene={() => render()}
      createObjectURL={() => 'blob:scene-render'}
      revokeObjectURL={() => undefined}
    />,
  );
  await mounter.settle();
  await mounter.settle();
  return { delivered, announced, closed: () => closed };
};

describe('PublicationImageSheet en mode rapide (#21836, option 1 tranchée le 2026-12-22)', () => {
  test('la carte part au format par défaut sans geste, l’atelier se referme et l’issue s’annonce', async () => {
    const sheet = await mountSheet(requestOf({ quick: true, scene: null }));
    expect(sheet.delivered).toEqual(['save']);
    expect(sheet.closed()).toBe(1);
    expect(sheet.announced).toContain('Image enregistrée dans la galerie');
  });

  test('sans mode rapide, rien ne part sans geste', async () => {
    const sheet = await mountSheet(requestOf({ quick: false, scene: null }));
    expect(sheet.delivered).toEqual([]);
    expect(sheet.closed()).toBe(0);
  });

  test('une œuvre composée dont le rendu échoue ne part pas en rapide : l’échec se dit, l’atelier reste ouvert', async () => {
    const sheet = await mountSheet(requestOf({ quick: true, scene: SCENE }), async () => null);
    await mounter.settle();
    expect(sheet.delivered).toEqual([]);
    expect(sheet.closed()).toBe(0);
    expect(sheet.announced).toContain('Impossible de créer l’image');
  });
});
