import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { translationHostOf, WithTranslation, type TranslationGesture } from '@/test-support/message-translation';

import { Bubble } from './bubble';
import { FocalRow } from './focal-row';

/**
 * LES DEUX RÔLES D'UNE SUITE, DANS LES DEUX PEAUX DU FIL (bulles ; rangée
 * plate des modes `focal` et `script`) :
 * - #24663 — la bande de drapeaux suit le PORTEUR que `place()` a élu (le
 *   dernier message TRADUISIBLE), pas la queue ; et son choix vaut pour la suite ;
 * - #24664 — un message SUPPRIMÉ à la place de l'identité (tête en rangée plate,
 *   queue en bulle) garde l'avatar et le nom de son auteur.
 */
const SENDER = {
  id: 'p-amina',
  conversationId: 'c-1',
  userId: 'u-amina',
  displayName: 'Amina Diallo',
  type: 'user',
  role: 'member',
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
} as const satisfies Message['sender'];

const message = (overrides: Partial<Message> = {}): Message => ({
  id: 'm-1',
  conversationId: 'c-1',
  senderId: 'u-amina',
  content: 'Hello there',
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
  createdAt: new Date('2026-12-18T09:00:00.000Z'),
  timestamp: new Date('2026-12-18T09:00:00.000Z'),
  translations: [
    { id: 't-1', messageId: 'm-1', targetLanguage: 'fr', translatedContent: 'Bonjour', translationModel: 'medium', createdAt: new Date('2026-12-18T09:00:00.000Z') },
  ],
  sender: SENDER,
  ...overrides,
});

const DELETED = message({ content: '', translations: [], deletedAt: new Date('2026-12-18T09:05:00.000Z') });

const placed = (m: Message, role: Partial<PlacedMessage>): PlacedMessage => ({ message: m, head: true, tail: true, opensDay: null, ...role });

type Skin = 'bubble' | 'row';

const row = (skin: Skin, place: PlacedMessage, journal: TranslationGesture[] = []) => (
  <WithTranslation host={translationHostOf(journal, { accountDisplay: 'translated' })}>{skinned(skin, place)}</WithTranslation>
);

const skinned = (skin: Skin, place: PlacedMessage) =>
  skin === 'bubble' ? (
    <Bubble place={place} languages={['fr', 'en']} isGrouped viewerId="u-viewer" ephemeralDeadline={{ state: 'none' }} onJumpToMessage={() => {}} />
  ) : (
    <FocalRow mode="focal" group place={place} languages={['fr', 'en']} viewerId="u-viewer" ephemeralDeadline={{ state: 'none' }} onJumpToMessage={() => {}} />
  );

const html = (skin: Skin, place: PlacedMessage) => renderToStaticMarkup(row(skin, place));

for (const skin of ['bubble', 'row'] as const) describe(`L’action de traduction suit le porteur de la suite (#24663, #26314) — ${skin}`, () => {
  test('un message traduit au MILIEU de sa suite, élu porteur, montre l’action', () => {
    expect(html(skin, placed(message(), { tail: false, flagGroup: ['m-1', 'm-2'] }))).toContain('data-kit-translation-mark');
  });

  test('la QUEUE que `place()` n’a pas élue ne montre aucune action', () => {
    expect(html(skin, placed(message(), { tail: true, flagGroup: null }))).not.toContain('data-kit-translation-mark');
  });
});

for (const skin of ['bubble', 'row'] as const) describe(`Le geste du pied vaut pour la suite (#24663) — ${skin}`, () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  beforeAll(() => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterAll(async () => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  test('toucher l’action du pied traduit TOUTE la suite', () => {
    const journal: TranslationGesture[] = [];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    act(() => root.render(row(skin, placed(message(), { tail: false, flagGroup: ['m-1', 'm-2'] }), journal)));
    const action = container.querySelector<HTMLButtonElement>('[data-kit-translation-mark] button');
    expect(action).not.toBeNull();
    act(() => action?.click());
    expect(journal).toEqual([['show', 'm-1', 'en', ['m-1', 'm-2']]]);
    act(() => root.unmount());
    container.remove();
  });
});

describe('Un message supprimé garde l’identité de sa suite (#24664)', () => {
  test('bulles : supprimé en QUEUE d’une suite reçue ⇒ avatar et nom de l’auteur', () => {
    const markup = html('bubble', placed(DELETED, { head: false, tail: true }));
    expect(markup).toContain('Message supprimé');
    expect(markup).toContain('Amina Diallo');
  });

  test('bulles : supprimé au MILIEU ⇒ le tombstone seul, l’identité reste à la queue', () => {
    expect(html('bubble', placed(DELETED, { head: true, tail: false }))).not.toContain('Amina Diallo');
  });

  test('rangée plate : supprimé en TÊTE de suite ⇒ avatar et nom de l’auteur', () => {
    const markup = html('row', placed(DELETED, { head: true, tail: false }));
    expect(markup).toContain('Message supprimé');
    expect(markup).toContain('Amina Diallo');
  });

  test('rangée plate : supprimé SEUL ⇒ son auteur reste nommé', () => {
    expect(html('row', placed(DELETED, { head: true, tail: true }))).toContain('Amina Diallo');
  });

  test('rangée plate : supprimé en continuation ⇒ le tombstone seul', () => {
    expect(html('row', placed(DELETED, { head: false, tail: true }))).not.toContain('Amina Diallo');
  });
});
