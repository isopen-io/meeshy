import { act } from 'react';
import type { Virtualizer } from '@tanstack/react-virtual';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import type { Viewer } from '@/lib/api/viewer';
import { place } from '@/lib/grouping';
import type { ThreadScene } from '@/lib/reading-mode/scene';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { translationHostOf, WithTranslation, type TranslationGesture } from '@/test-support/message-translation';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { ThreadModes } from './thread-modes';

/**
 * #24663, SUR LE CHEMIN PRODUIT — `place()` élit le dernier message
 * TRADUISIBLE d'une suite qui finit par un sticker, et le drapeau « Voir en français » de son pied
 * remet au fil le choix de TOUTE la suite, dans les trois modes de lecture.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const SENDER = {
  id: 'p-amina',
  conversationId: 'c-flags',
  userId: 'u-amina',
  displayName: 'Amina Diallo',
  type: 'user' as const,
  role: 'member' as const,
  language: 'en',
  permissions: {
    canSendMessages: true,
    canSendFiles: true,
    canSendImages: true,
    canSendVideos: true,
    canSendAudios: true,
    canSendLocations: true,
    canSendLinks: true,
  },
  isActive: true,
  joinedAt: new Date('2026-01-01T00:00:00.000Z'),
  isOnline: false,
};

const messageOf = (id: string, minute: number, overrides: Partial<Message> = {}): Message =>
  ({
    id,
    conversationId: 'c-flags',
    senderId: 'u-amina',
    content: `Hello ${id}`,
    originalLanguage: 'en',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 1,
    readCount: 1,
    reactionCount: 0,
    isEncrypted: false,
    createdAt: new Date(`2026-12-18T09:0${minute}:00.000Z`),
    timestamp: new Date(`2026-12-18T09:0${minute}:00.000Z`),
    translations: [
      { id: `t-${id}`, messageId: id, targetLanguage: 'fr', translatedContent: `Bonjour ${id}`, translationModel: 'medium', createdAt: new Date('2026-12-18T09:00:00.000Z') },
    ],
    sender: SENDER,
    ...overrides,
  }) as Message;

const PLACED = place(
  [messageOf('m-1', 1), messageOf('m-2', 2), messageOf('m-3', 3, { content: '', translations: [] })],
  { locale: 'fr', now: Date.parse('2026-12-18T12:00:00.000Z'), translationOf: (message) => (message.content !== '' ? { action: 'show-original' } : { action: 'none' }) },
);

const virtualizerOf = (count: number): Virtualizer<HTMLElement, Element> =>
  ({
    getTotalSize: () => count * 88,
    getVirtualItems: () =>
      Array.from({ length: count }, (_unused, index) => ({ index, start: index * 88, end: (index + 1) * 88, size: 88, key: index, lane: 0 })),
    measureElement: () => {},
  }) as unknown as Virtualizer<HTMLElement, Element>;

const VIEWER: Viewer = { id: 'u-viewer', username: 'viewer', displayName: 'Vous' } as unknown as Viewer;
const SCENE: ThreadScene = { elected: null, noteProgrammaticScroll: () => {} } as unknown as ThreadScene;

for (const mode of ['bubbles', 'focal', 'script'] as const) describe(`l’action de traduction d’une suite qui finit par un sticker — ${mode}`, () => {
  test('le pied du dernier message traduisible porte l’action, et elle vaut pour la suite', async () => {
    const journal: TranslationGesture[] = [];
    const host = await mounter.mount(
      <WithTranslation host={translationHostOf(journal)}>
      <ThreadModes
        mode={mode}
        viewer={VIEWER}
        placed={PLACED}
        virtualizer={virtualizerOf(PLACED.length)}
        scene={SCENE}
        readerLanguages={[]}
        group
        highlightedId={null}
        expiredIds={new Set()}
        jumpToMessage={() => {}}
        typists={[]}
        unreadSeparatorMessageId={null}
        unreadCount={0}
        selection={null}
      />
      </WithTranslation>,
    );
    const action = host.querySelector<HTMLButtonElement>('[data-message="m-2"] [data-kit-translation-mark] button');
    expect([action?.textContent, action?.getAttribute('aria-label')]).toEqual(['🇫🇷', 'Voir en français']);
    expect(host.querySelector('[data-message="m-1"] [data-kit-translation-mark]')).toBeNull();
    act(() => action?.click());
    expect(journal).toEqual([['show', 'm-2', 'fr', ['m-1', 'm-2', 'm-3']]]);
  });
});
