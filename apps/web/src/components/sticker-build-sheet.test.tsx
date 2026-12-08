import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { StickerSemantics } from '@meeshy/shared/types/sticker-copy';
import type { StickerDefinition } from '@meeshy/shared/types/sticker-definition';
import type { StickerVideoWindow } from '@meeshy/shared/utils/sticker-composition';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { STICKER_FAVORITES_KEY } from '@/lib/stickers/favorites';
import { registerBuiltStickerSender, type BuiltStickerPick } from '@/lib/stickers/sticker-build-request';
import type { StickerBuildSubject } from '@/lib/stickers/sticker-build-subject';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StickerBuildSheet, type StickerBuildPorts } from './sticker-build-sheet';

/**
 * « CONSTRUIRE UN STICKER » DE BOUT EN BOUT (#22985) — pour chacun des cinq
 * genres de réponse : l'aperçu se construit sur l'appareil, Enregistrer le
 * range dans « Mes stickers » avec ce qu'il veut dire, Favori le garde en
 * favori, Envoyer le fait partir par le composeur du fil.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadMessagePiecesCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
const releases: Array<() => void> = [];
afterEach(() => {
  mounter.unmountAll();
  releases.splice(0).forEach((release) => release());
  localStorage.removeItem(STICKER_FAVORITES_KEY);
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const until = async (probe: () => boolean) => {
  for (let i = 0; i < 100 && !probe(); i += 1) await act(settle);
};
const $ = (selector: string) => document.querySelector(selector) as HTMLButtonElement | null;
const click = async (selector: string) => {
  await act(async () => $(selector)?.click());
};

const REPLIES: readonly StickerBuildSubject['reply'][] = [
  { kind: 'text', text: 'trop bien' },
  { kind: 'emoji', text: '😂' },
  { kind: 'sticker', url: 'https://gate/r.gif' },
  { kind: 'image', url: 'https://gate/p.jpg' },
  { kind: 'video', url: 'https://gate/v.mp4', durationSeconds: 8 },
];

const subjectOf = (reply: StickerBuildSubject['reply']): StickerBuildSubject => ({ origin: { url: 'https://gate/s.png', sticker: { templateId: 'cat.animes.duo-calin-a' } }, reply });

const definition = (id: string): StickerDefinition => ({
  id,
  name: null,
  origin: 'upload',
  mimeType: 'image/gif',
  fileUrl: `https://gate/${id}.gif`,
  width: 512,
  height: 512,
  sizeBytes: 3,
  animated: true,
  createdAt: '2026-12-08T22:00:00.000Z',
  lastUsedAt: '2026-12-08T22:00:00.000Z',
});

const portsRecording = () => {
  const built: Array<StickerVideoWindow | null> = [];
  const saved: StickerSemantics[] = [];
  const file = new File([new Uint8Array([0x47, 0x49, 0x46])], 'sticker-construit.gif', { type: 'image/gif' });
  const ports: StickerBuildPorts = {
    build: async ({ window }) => {
      built.push(window);
      return file;
    },
    save: async (_file, semantics) => {
      saved.push(semantics);
      return definition(`s${saved.length}`);
    },
    originSemantics: async () => ({ templateId: 'cat.animes.duo-calin-a', mood: 'joie' }),
    filmstrip: async () => [],
  };
  return { ports, built, saved, file };
};

const mountSheet = (subject: StickerBuildSubject, ports: StickerBuildPorts, closed: { count: number } = { count: 0 }) =>
  mounter.mount(
    <QueryClientProvider client={new QueryClient()}>
      <StickerBuildSheet subject={subject} ports={ports} announce={() => {}} onClose={() => (closed.count += 1)} />
    </QueryClientProvider>,
  );

describe('construire un sticker, pour chacun des cinq genres de réponse', () => {
  for (const reply of REPLIES) {
    test(`${reply.kind} : l’aperçu se construit, Envoyer l’enregistre puis le fait partir par le composeur`, async () => {
      const sent: BuiltStickerPick[] = [];
      releases.push(registerBuiltStickerSender((picked) => sent.push(picked)));
      const { ports, built, saved, file } = portsRecording();
      const closed = { count: 0 };
      await mountSheet(subjectOf(reply), ports, closed);
      await until(() => document.querySelector('[data-build-preview] img') !== null);

      expect(built[0]).toEqual(reply.kind === 'video' ? { start: 0, end: 3 } : null);
      await click('[data-build-send]');
      await until(() => sent.length === 1);

      expect(saved[0]?.composition).toEqual({ replyKind: reply.kind, originTemplateId: 'cat.animes.duo-calin-a' });
      expect(saved[0]?.mood).toBe('joie');
      expect(sent[0]).toEqual({ file, sticker: { stickerId: 's1' } });
      expect(closed.count).toBe(1);
    });
  }
});

describe('les trois gestes', () => {
  test('Enregistrer range le sticker une seule fois, et Favori le garde en favori sans le ranger deux fois', async () => {
    const { ports, saved } = portsRecording();
    await mountSheet(subjectOf({ kind: 'text', text: 'trop bien' }), ports);
    await until(() => $('[data-build-save]')?.disabled === false);
    await click('[data-build-save]');
    await until(() => $('[data-build-save]')?.textContent === 'Dans mes stickers');
    await click('[data-build-favorite]');
    await until(() => $('[data-build-favorite]')?.getAttribute('aria-pressed') === 'true');

    expect(saved).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(STICKER_FAVORITES_KEY) ?? '[]')).toEqual([{ kind: 'library', value: 's1' }]);
  });

  test('sans composeur à l’écoute, Envoyer n’est pas offert', async () => {
    const { ports } = portsRecording();
    await mountSheet(subjectOf({ kind: 'emoji', text: '😂' }), ports);
    await until(() => $('[data-build-save]')?.disabled === false);
    expect($('[data-build-send]')).toBeNull();
  });

  test('un sticker qui ne se construit pas le dit, et rien ne s’enregistre', async () => {
    const { ports, saved } = portsRecording();
    await mountSheet(subjectOf({ kind: 'image', url: 'https://gate/p.jpg' }), { ...ports, build: async () => null });
    await until(() => document.querySelector('[data-build-preview] [role="status"]')?.textContent === 'Ce sticker n’a pas pu être construit');
    expect($('[data-build-save]')?.disabled).toBe(true);
    expect(saved).toHaveLength(0);
  });

  test('déplacer la fenêtre d’une vidéo reconstruit le sticker sur la nouvelle partie', async () => {
    const { ports, built } = portsRecording();
    await mountSheet(subjectOf({ kind: 'video', url: 'https://gate/v.mp4', durationSeconds: 8 }), ports);
    await until(() => built.length === 1);
    const handle = document.querySelector('[data-window]') as HTMLElement;
    act(() => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', shiftKey: true }));
    });
    await until(() => built.length === 2);
    expect(built[1]).toEqual({ start: 1, end: 4 });
  });
});
