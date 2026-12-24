import { describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import { place } from '@/lib/grouping';

import { FLAG_HANDOFF_IN_START, FLAG_HANDOFF_OUT_END, flagCarriersOf, flagHandoffsOf, flagMotionOf } from './flag-handoff';
import { translatedLanguagesOf } from './message';

const NOW = Date.parse('2026-12-18T12:00:00Z');

const msg = (id: string, overrides: Partial<Message> = {}): Message => ({
  id,
  conversationId: 'c1',
  senderId: 'u1',
  content: id,
  originalLanguage: 'en',
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  deliveredCount: 0,
  readCount: 0,
  reactionCount: 0,
  isEncrypted: false,
  translations: [],
  createdAt: new Date('2026-12-18T10:00:00Z'),
  timestamp: new Date('2026-12-18T10:00:00Z'),
  ...overrides,
});

const translated = (id: string, overrides: Partial<Message> = {}): Message =>
  msg(id, {
    translations: [
      { id: `t-${id}`, messageId: id, targetLanguage: 'fr', translatedContent: `fr-${id}`, translationModel: 'medium', createdAt: new Date('2026-12-18T10:00:00Z') },
    ],
    ...overrides,
  });

const carriers = (messages: readonly Message[]) => flagCarriersOf(place(messages, { locale: 'fr', now: NOW, offersTranslation: (message) => translatedLanguagesOf(message).length > 0 }));
const handoffs = (before: readonly Message[], after: readonly Message[]) => flagHandoffsOf({ previous: carriers(before), next: carriers(after) });

describe('le porteur des drapeaux d’une suite change (#25180)', () => {
  test('chaque membre d’une suite connaît son porteur, par clé de rangée', () => {
    expect([...carriers([translated('a'), translated('b'), msg('c', { content: '' })])]).toEqual([
      ['a', 'b'],
      ['b', 'b'],
      ['c', 'b'],
    ]);
  });

  test('une suite sans message traduisible n’a aucun porteur', () => {
    expect(carriers([msg('a'), msg('b')]).size).toBe(0);
  });

  test('la clé est le clientMessageId quand il existe : l’accusé ne change pas de porteur', () => {
    const optimistic = { ...translated('cid-1'), clientMessageId: 'cid-1' };
    const confirmed = { ...translated('s-1'), clientMessageId: 'cid-1' };
    expect(handoffs([translated('a'), optimistic], [translated('a'), confirmed])).toEqual([]);
  });

  test('un message traduit rejoint la suite : les drapeaux passent de l’ancien porteur au nouveau', () => {
    expect(handoffs([translated('a')], [translated('a'), translated('b')])).toEqual([{ from: 'a', to: 'b' }]);
  });

  test('la traduction du dernier message arrive plus tard : le passage se fait à ce moment', () => {
    expect(handoffs([translated('a'), msg('b')], [translated('a'), translated('b')])).toEqual([{ from: 'a', to: 'b' }]);
  });

  test('un message non traduisible rejoint la suite : le porteur ne bouge pas', () => {
    expect(handoffs([translated('a')], [translated('a'), msg('b')])).toEqual([]);
  });

  test('rien ne change : aucun passage', () => {
    expect(handoffs([translated('a'), translated('b')], [translated('a'), translated('b')])).toEqual([]);
  });

  test('l’ancien porteur a quitté le fil : il n’y a personne chez qui effacer', () => {
    expect(handoffs([translated('a'), translated('b')], [translated('a')])).toEqual([]);
  });

  test('un autre auteur prend la suite : chaque suite garde ses drapeaux', () => {
    expect(handoffs([translated('a')], [translated('a'), translated('b', { senderId: 'u2' })])).toEqual([]);
  });
});

describe('les fenêtres du passage', () => {
  test('le fondu sortant finit avant que le fondu entrant commence', () => {
    expect(FLAG_HANDOFF_OUT_END).toBe(0.4);
    expect(FLAG_HANDOFF_IN_START).toBe(0.6);
  });

  test('ce que chaque rangée joue', () => {
    const motion = { vanishing: new Set(['a']), appearing: new Set(['b']) };
    expect(flagMotionOf(motion, 'a')).toEqual({ flagMotion: 'vanishing' });
    expect(flagMotionOf(motion, 'b')).toEqual({ flagMotion: 'appearing' });
    expect(flagMotionOf(motion, 'c')).toEqual({});
    expect(flagMotionOf(null, 'a')).toEqual({});
  });
});
