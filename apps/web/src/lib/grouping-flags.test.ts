import { describe, expect, test } from 'bun:test';

import type { Message } from './api/types';
import { carriesGroupFlags, place, type PlacedMessage } from './grouping';
import { translatedLanguagesOf } from './view/message';

/**
 * #24663 — LES DRAPEAUX D'UNE SUITE SE POSENT SUR SON DERNIER MESSAGE
 * TRADUISIBLE, jamais sur son dernier message tout court. Une suite qui finit
 * par un sticker, un emoji seul ou un média sans texte perdait sa bande : le
 * choix de langue de tout le groupe n'avait plus de porte.
 */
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

const sticker = (id: string): Message => msg(id, { content: '', translations: [] });

const placed = (messages: readonly Message[]) => place(messages, { locale: 'fr', now: NOW, offersTranslation: (message) => translatedLanguagesOf(message).length > 0 });
const carriers = (rows: readonly PlacedMessage[]) => rows.filter(carriesGroupFlags).map((row) => row.message.id);

describe('Les drapeaux d’une suite (#24663)', () => {
  test('une suite qui finit par un message NON traduisible pose ses drapeaux sur le dernier TRADUISIBLE', () => {
    const rows = placed([translated('a'), translated('b'), sticker('c')]);
    expect(carriers(rows)).toEqual(['b']);
  });

  test('le porteur connaît TOUTE sa suite, sticker compris : le choix s’applique au groupe entier', () => {
    const rows = placed([translated('a'), translated('b'), sticker('c')]);
    expect(rows.find((row) => row.message.id === 'b')?.flagGroup).toEqual(['a', 'b', 'c']);
  });

  test('une suite qui finit par un message traduisible le garde porteur — la queue, comme avant', () => {
    const rows = placed([translated('a'), translated('b')]);
    expect(carriers(rows)).toEqual(['b']);
  });

  test('une suite sans aucun message traduisible ne porte aucun drapeau', () => {
    expect(carriers(placed([sticker('a'), sticker('b')]))).toEqual([]);
  });

  test('un message VOILÉ ne porte pas les drapeaux : le dernier traduisible EN CLAIR les prend', () => {
    const rows = placed([translated('a'), translated('b', { isBlurred: true })]);
    expect(carriers(rows)).toEqual(['a']);
  });

  test('un message SUPPRIMÉ ne porte pas les drapeaux', () => {
    const rows = placed([translated('a'), translated('b', { deletedAt: new Date('2026-12-18T11:00:00Z') })]);
    expect(carriers(rows)).toEqual(['a']);
  });

  test('chaque suite a SON porteur — deux auteurs, deux jeux', () => {
    const rows = placed([translated('a'), sticker('b'), translated('c', { senderId: 'u2' }), translated('d', { senderId: 'u2' }), msg('e', { senderId: 'u2', content: '' })]);
    expect(carriers(rows)).toEqual(['a', 'd']);
    expect(rows.find((row) => row.message.id === 'd')?.flagGroup).toEqual(['c', 'd', 'e']);
  });

  test('une rangée composée À LA MAIN (sans verdict de `place`) garde la loi d’avant : la queue porte', () => {
    const row: PlacedMessage = { message: sticker('x'), head: true, tail: true, opensDay: null };
    expect(carriesGroupFlags(row)).toBe(true);
    expect(carriesGroupFlags({ ...row, tail: false })).toBe(false);
  });
});
