import { describe, expect, it } from 'vitest';

import vectors from '../../fixtures/conversation-trace.vectors.json';
import {
  conversationTraceFallbackText,
  conversationTraceMetadata,
  conversationTraceText,
  parseConversationTrace,
} from '../conversation-trace';

const awa = { participantId: 'p-1', displayName: 'Awa', isAnonymous: false };

describe('#26335 — la trace dans la langue du lecteur (vecteurs communs aux trois clients)', () => {
  it.each(vectors.text)('$_label : $expected', ({ language, metadata, expected }) => {
    const trace = parseConversationTrace(metadata);
    expect(trace).not.toBeNull();
    expect(conversationTraceText(trace!, language)).toBe(expected);
  });

  it.each(vectors.unreadable.map((metadata) => ({ metadata })))('n’est pas une trace : $metadata', ({ metadata }) => {
    expect(parseConversationTrace(metadata)).toBeNull();
  });
});

describe('#26335 — la fabrique de la métadonnée', () => {
  it('se relit telle qu’elle s’écrit, une seule fois ne portant pas de nombre', () => {
    const once = conversationTraceMetadata({ actor: awa, action: 'peek' });
    expect(once).toEqual({ kind: 'conversation-trace', actor: awa, action: 'peek' });
    const thrice = conversationTraceMetadata({ actor: awa, action: 'recording', count: 3 });
    expect(parseConversationTrace(JSON.parse(JSON.stringify(thrice)))).toEqual({ ...once, action: 'recording', count: 3 });
  });

  it('nettoie le nom et le pseudo, et ne garde que les champs déclarés', () => {
    const actor = { ...awa, displayName: 'Bo\u202eb', username: 'bo\u202eb', role: 'admin' };
    expect(conversationTraceMetadata({ actor, action: 'peek', count: 5000 })).toEqual({
      kind: 'conversation-trace',
      actor: { participantId: 'p-1', displayName: 'Bob', username: 'bob', isAnonymous: false },
      action: 'peek',
      count: 999,
    });
  });

  it('un pseudo ne s’écrit que pour un inscrit, et seulement s’il dit quelque chose', () => {
    expect(conversationTraceMetadata({ actor: { ...awa, isAnonymous: true, username: 'awa' }, action: 'peek' }).actor).toEqual({ ...awa, isAnonymous: true });
    expect(conversationTraceMetadata({ actor: { ...awa, username: '\u200b ' }, action: 'peek' }).actor).toEqual(awa);
  });

  it('le repli stocké est la phrase française', () => {
    expect(conversationTraceFallbackText(conversationTraceMetadata({ actor: awa, action: 'screenshot' }))).toBe('Awa a fait une capture d’écran');
    expect(conversationTraceFallbackText(conversationTraceMetadata({ actor: { ...awa, username: 'awa.diop' }, action: 'peek', count: 3 }))).toBe('Awa (@awa.diop) a épié la conversation · 3 fois');
  });
});
