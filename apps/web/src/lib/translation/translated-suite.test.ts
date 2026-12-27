import { describe, expect, test } from 'bun:test';

import type { Message } from '../api/types';
import { suiteAround } from './translated-suite';

/**
 * La suite qu'un geste de traduction touche est CELLE QUE LE FIL DESSINE (#25144) :
 * mêmes auteur, même jour du lecteur, moins de trois minutes de voisin à voisin.
 * `suiteAround` n'a pas sa propre règle — elle lit la loi de regroupement du fil, et
 * ces témoins gardent qu'elle la lit AVEC le calendrier que le fil lui donne.
 */
const msg = (id: string, senderId: string, createdAt: string): Message => ({
  id,
  conversationId: 'c1',
  senderId,
  content: id,
  originalLanguage: 'fr',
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
  createdAt: new Date(createdAt),
  timestamp: new Date(createdAt),
});

describe('suiteAround — la suite que le fil dessine', () => {
  test('un message inconnu n’a pas de suite', () => {
    expect(suiteAround([msg('a', 'u1', '2026-09-06T08:00:00Z')], 'absent')).toEqual([]);
  });

  test('les messages d’une même personne, de voisin à voisin sous trois minutes, ne font qu’une suite', () => {
    const thread = [
      msg('a', 'u1', '2026-09-06T08:00:00Z'),
      msg('b', 'u1', '2026-09-06T08:02:00Z'),
      msg('c', 'u1', '2026-09-06T08:04:00Z'),
    ];
    expect(suiteAround(thread, 'b')).toEqual(['a', 'b', 'c']);
  });

  test('un silence de trois minutes rompt la suite : la traduction d’un message ne touche pas celle d’après', () => {
    const thread = [
      msg('a', 'u1', '2026-09-06T08:00:00Z'),
      msg('b', 'u1', '2026-09-06T08:02:00Z'),
      msg('c', 'u1', '2026-09-06T08:05:00Z'),
    ];
    expect({ first: suiteAround(thread, 'a'), second: suiteAround(thread, 'c') }).toEqual({ first: ['a', 'b'], second: ['c'] });
  });

  test('une autre personne rompt la suite', () => {
    const thread = [msg('a', 'u1', '2026-09-06T08:00:00Z'), msg('b', 'u2', '2026-09-06T08:01:00Z'), msg('c', 'u1', '2026-09-06T08:02:00Z')];
    expect(suiteAround(thread, 'a')).toEqual(['a']);
  });

  test('le calendrier du lecteur tranche la frontière du jour : minuit à New York n’est pas minuit à Greenwich', () => {
    const thread = [msg('a', 'u1', '2026-09-06T23:59:00Z'), msg('b', 'u1', '2026-09-07T00:01:00Z')];
    expect({
      utc: suiteAround(thread, 'a', 'UTC'),
      newYork: suiteAround(thread, 'a', 'America/New_York'),
    }).toEqual({ utc: ['a'], newYork: ['a', 'b'] });
  });
});
