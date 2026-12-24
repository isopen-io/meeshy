/**
 * #7593 — les avis de vie du groupe (retrait, départ, renommage, image) et
 * l'ajout par un tiers portent leur sens dans `Message.metadata`, validé par
 * `parseConversationNotice` / `parseJoinNotice` — jamais par un cast.
 */

import { describe, it, expect } from 'vitest';
import {
  parseConversationNotice,
  CONVERSATION_NOTICE_KINDS,
} from '../utils/conversation-notice.js';
import { composeConversationPreview } from '../utils/conversation-preview.js';
import { parseJoinNotice, JOIN_NOTICE_KIND } from '../utils/join-notice.js';

const demo = { participantId: 'p-demo', displayName: 'Demo' };
const bob = { participantId: 'p-bob', displayName: 'Bob' };

describe('parseConversationNotice', () => {
  it('reconnaît un retrait par un tiers : acteur et cible', () => {
    const notice = { kind: 'member-removed', actor: demo, target: bob };
    expect(parseConversationNotice(notice)).toEqual(notice);
  });

  it('reconnaît un départ volontaire, un renommage et un changement d’image', () => {
    for (const kind of ['member-left', 'conversation-renamed', 'conversation-image'] as const) {
      expect(parseConversationNotice({ kind, actor: demo })).toEqual({ kind, actor: demo });
    }
  });

  it('les six familles sont déclarées une fois', () => {
    expect([...CONVERSATION_NOTICE_KINDS].sort()).toEqual(
      ['conversation-background', 'conversation-image', 'conversation-renamed', 'member-left', 'member-removed', 'message-lifetime'],
    );
  });

  it('#26356 — lit un fond commun changé ou rétabli, et rien d’autre', () => {
    for (const change of ['set', 'reset'] as const) {
      expect(parseConversationNotice({ kind: 'conversation-background', actor: demo, change })).toEqual({ kind: 'conversation-background', actor: demo, change });
    }
    for (const change of [undefined, null, 'blurred']) {
      expect(parseConversationNotice({ kind: 'conversation-background', actor: demo, change })).toBeNull();
    }
  });

  it('#26356 — la ligne de liste dit qui a changé le fond, dans la langue du lecteur', () => {
    const line = (language: string, state: string) => composeConversationPreview({
      viewerId: 'u-me',
      language,
      preferredLanguages: [language],
      now: new Date('2026-12-24T10:00:00.000Z'),
      lastMessage: {
        id: 'm-1',
        senderId: 'u-awa',
        createdAt: new Date('2026-12-24T09:59:00.000Z'),
        messageType: 'system',
        systemEvent: { key: 'system.conversation-background', params: { actor: 'Awa', state } },
      },
    } as never).segments.map((segment) => ('text' in segment ? segment.text : '')).join('');
    expect(line('fr', 'set')).toBe('Awa a changé le fond');
    expect(line('fr', 'reset')).toBe('Awa a rétabli le fond d’origine');
    expect(line('en', 'set')).toBe('Awa changed the background');
    expect(line('ar', 'reset')).toBe('أعاد Awa الخلفية الأصلية');
  });

  it('#26334 — lit toute durée de vie qui se dit, désactivation comprise, même au-delà de ce qu’un réglage accepte', () => {
    for (const seconds of [60, 6_000_000, 157_680_000, 2 * 157_680_000, null]) {
      expect(parseConversationNotice({ kind: 'message-lifetime', actor: demo, seconds })).toEqual({ kind: 'message-lifetime', actor: demo, seconds });
    }
    for (const seconds of [0, 59, 61, -60, '3600', undefined]) {
      expect(parseConversationNotice({ kind: 'message-lifetime', actor: demo, seconds })).toBeNull();
    }
  });

  it('rend null pour une forme partielle, un autre kind ou un non-objet', () => {
    expect(parseConversationNotice({ kind: 'member-removed', actor: demo })).toBeNull();
    expect(parseConversationNotice({ kind: 'member-left', actor: { participantId: 'p' } })).toBeNull();
    expect(parseConversationNotice({ kind: 'member-left', actor: { participantId: '', displayName: 'X' } })).toBeNull();
    expect(parseConversationNotice({ kind: 'call', actor: demo })).toBeNull();
    expect(parseConversationNotice(null)).toBeNull();
    expect(parseConversationNotice('member-left')).toBeNull();
  });

  it('ne garde que les champs déclarés', () => {
    expect(parseConversationNotice({ kind: 'member-left', actor: { ...demo, extra: 1 }, junk: true })).toEqual({
      kind: 'member-left',
      actor: demo,
    });
  });
});

describe('parseJoinNotice — ajout par un tiers', () => {
  const base = { kind: JOIN_NOTICE_KIND, participantId: 'p-bob', displayName: 'Bob', isAnonymous: false, viaShareLink: false };

  it('porte l’auteur de l’ajout quand un membre en a ajouté un autre', () => {
    expect(parseJoinNotice({ ...base, addedBy: demo })).toEqual({ ...base, addedBy: demo });
  });

  it('un avis sans auteur d’ajout reste une arrivée de soi-même', () => {
    expect(parseJoinNotice(base)).toEqual(base);
  });

  it('un auteur d’ajout mal formé est ignoré, l’avis reste reconnu', () => {
    expect(parseJoinNotice({ ...base, addedBy: { displayName: 'Demo' } })).toEqual(base);
  });
});
