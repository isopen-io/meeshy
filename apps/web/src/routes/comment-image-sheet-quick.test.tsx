import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PostComment } from '@/lib/api/publication-comments';
import { INITIAL_MESSAGE_CARD_FORMAT, MESSAGE_CARD_FORMAT_KEY } from '@/lib/export/message-card-format';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadExportCardCatalog } from '@/lib/i18n-export-card-catalog';
import type { SafeStorage } from '@/lib/storage';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CommentImageSheet, { type CommentImageRequest, type CommentSheetPorts } from './comment-image-sheet';

/**
 * « IMAGER RAPIDE » UN COMMENTAIRE (#25596, miroir `CommentImagerTarget.swift`
 * et `request.quickly`) — l'atelier n'est que le retour visuel : la carte part
 * au format par défaut dès qu'elle est peinte, l'atelier se referme, et
 * l'issue s'annonce par la voix de l'HÔTE, qui survit à la fermeture.
 */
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

const COMMENT: PostComment = {
  id: 'c1',
  content: 'Superbe photo',
  createdAt: '2026-10-08T10:01:00.000Z',
  author: { id: 'u-noa', username: 'noa', displayName: 'Noa' },
};

const withDefault: SafeStorage = {
  getItem: (key) => (key === MESSAGE_CARD_FORMAT_KEY ? JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT) : null),
  setItem: () => undefined,
  removeItem: () => undefined,
};

const mountSheet = async (request: CommentImageRequest) => {
  const delivered: string[] = [];
  const announced: string[] = [];
  let closed = 0;
  const ports: CommentSheetPorts = {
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
    <CommentImageSheet
      request={request}
      handle="moi"
      onClose={() => {
        closed += 1;
      }}
      announce={(message) => void announced.push(message)}
      ports={ports}
    />,
  );
  await mounter.settle();
  await mounter.settle();
  return { delivered, announced, closed: () => closed };
};

describe('CommentImageSheet en mode rapide (#25596)', () => {
  test('la carte du commentaire part au format par défaut sans geste, l’atelier se referme et l’issue s’annonce chez l’hôte', async () => {
    const sheet = await mountSheet({ comment: COMMENT, servedText: COMMENT.content, parent: null, quick: true });
    expect(sheet.delivered).toEqual(['save']);
    expect(sheet.closed()).toBe(1);
    expect(sheet.announced).toContain('Image enregistrée dans la galerie');
  });

  test('sans mode rapide, rien ne part sans geste', async () => {
    const sheet = await mountSheet({ comment: COMMENT, servedText: COMMENT.content, parent: null });
    expect(sheet.delivered).toEqual([]);
    expect(sheet.closed()).toBe(0);
  });
});
