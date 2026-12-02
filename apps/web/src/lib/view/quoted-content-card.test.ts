import { describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';

import { quotedContentCandidatesOf } from './quoted-content-card';

/**
 * Répondre à un message-carte montre la carte dans la citation, la réponse
 * dessous — miroir de `QuotedContentCardTests` (iOS).
 */

const REEL = '0123456789abcdef01234567';

const quote = (partial: Partial<Message> = {}) =>
  ({ content: '', sender: { type: 'user' }, ...partial }) as Pick<Message, 'content' | 'sender' | 'anonymousSender' | 'trackingLinks'>;

const open = { isProtected: false, media: null };

describe('quotedContentCandidatesOf', () => {
  test('un lien suivi /l/ cité devient la carte de la citation', () => {
    expect(quotedContentCandidatesOf(quote({ content: 'Regarde https://meeshy.me/l/Ab3xYz' }), open)).toEqual([
      { kind: 'tracked', token: 'Ab3xYz' },
    ]);
  });

  test("l'adresse directe d'un réel aussi", () => {
    const [first] = quotedContentCandidatesOf(quote({ content: `🔗 Réel de Amani : https://meeshy.me/reel/${REEL}` }), open);
    expect(first).toMatchObject({ kind: 'content', postId: REEL });
  });

  test("un lien ordinaire n'a pas de carte", () => {
    expect(quotedContentCandidatesOf(quote({ content: 'https://example.com/a' }), open)).toEqual([]);
  });

  test("une citation protégée, un média cité ou un expéditeur sans compte n'en ont jamais", () => {
    const text = { content: 'https://meeshy.me/l/Ab3xYz' };
    expect(quotedContentCandidatesOf(quote(text), { isProtected: true, media: null })).toEqual([]);
    expect(quotedContentCandidatesOf(quote(text), { isProtected: false, media: {} as never })).toEqual([]);
    expect(quotedContentCandidatesOf(quote({ ...text, sender: { type: 'anonymous' } as never }), open)).toEqual([]);
  });
});
