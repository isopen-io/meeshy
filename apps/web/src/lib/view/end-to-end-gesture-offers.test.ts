import { beforeAll, describe, expect, test } from 'bun:test';

import { message } from '@/lib/api/fixtures-base';
import type { Message } from '@/lib/api/types';
import { loadMessagePiecesCatalog, translateMessagePieces } from '@/lib/i18n-message-pieces-catalog';
import { menuScope } from '@/test-support/menu-viewer';

import { mediaOffersWithin, menuConversationOf, messageActionsOf, type ActionScope } from './message-action-scope';
import { messageMenuContextOf, messageMenuItems, messagePinAction } from './message-actions';

/**
 * #24483 — LE WEB N'OFFRE NI DE RÉAGIR NI D'ÉPINGLER LÀ OÙ LE GESTE VOYAGE EN
 * SIGNAL CHIFFRÉ. La passerelle y refuse les routes en clair
 * (`409 E2EE_SIGNAL_CHANNEL_REQUIRED`) et le web n'envoie pas de signal : le
 * geste s'affichait puis s'annulait. Il est ABSENT, et le menu le dit.
 */
const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const AT = { now: NOW };

const row = (overrides: Partial<Message> = {}): Message =>
  message({ id: 'm-1', conversationId: 'c-a', senderId: 'u-other', content: 'Bonjour', originalLanguage: 'fr', translations: [], createdAt: new Date(NOW - 60_000), ...overrides });

const clear = menuScope();
const endToEnd = menuScope({}, { encryptionMode: 'e2ee' });
const servedOnly = (mode: string): ActionScope => menuScope({}, { encryptionMode: mode });
const sealedRow = row({ isEncrypted: true, encryptionMode: 'e2ee', content: '[Encrypted]' });

beforeAll(async () => {
  await loadMessagePiecesCatalog('fr');
});

describe('#24483 — réagir, depuis le web', () => {
  test('témoin du clair : la réaction s’offre', () => {
    expect(messageActionsOf(row(), clear, AT).verdicts.canReact).toBe(true);
  });

  test('absente sur un message chiffré de bout en bout, même dans une conversation servie en clair', () => {
    expect(messageActionsOf(sealedRow, clear, AT).verdicts.canReact).toBe(false);
    expect(messageActionsOf(row({ isEncrypted: true }), clear, AT).verdicts.canReact).toBe(false);
  });

  test('absente sur toute ligne d’une conversation chiffrée de bout en bout, écrite avant l’activation comprise', () => {
    expect(messageActionsOf(row(), endToEnd, AT).verdicts.canReact).toBe(false);
  });

  test('une ligne ou une conversation `server` / `hybrid` garde sa réaction', () => {
    expect(messageActionsOf(row({ isEncrypted: true, encryptionMode: 'server' }), clear, AT).verdicts.canReact).toBe(true);
    expect(messageActionsOf(row({ isEncrypted: true, encryptionMode: 'hybrid' }), servedOnly('hybrid'), AT).verdicts.canReact).toBe(true);
    expect(messageActionsOf(row(), servedOnly('server'), AT).verdicts.canReact).toBe(true);
  });

  test('la visionneuse et le menu d’une pièce suivent', () => {
    const offers = { react: true, reply: true, share: true, save: true, compose: true };
    expect(mediaOffersWithin(offers, messageActionsOf(row(), endToEnd, AT)).react).toBe(false);
    expect(mediaOffersWithin(offers, messageActionsOf(row(), clear, AT)).react).toBe(true);
  });
});

describe('#24483 — épingler, depuis le web', () => {
  test('témoin du clair : épingler et détacher s’offrent', () => {
    expect(messagePinAction(row(), clear, AT)).toBe('pin');
    expect(messagePinAction(row({ pinnedAt: new Date(NOW - 1000) }), clear, AT)).toBe('unpin');
  });

  test('absent sur un message chiffré de bout en bout', () => {
    expect(messagePinAction(sealedRow, clear, AT)).toBeNull();
    expect(messageActionsOf(sealedRow, clear, AT).groups.organize).toEqual([]);
  });

  test('absent sur toute ligne d’une conversation chiffrée de bout en bout, épinglée en clair avant l’activation comprise', () => {
    expect(messagePinAction(row(), endToEnd, AT)).toBeNull();
    expect(messagePinAction(row({ pinnedAt: new Date(NOW - 1000) }), endToEnd, AT)).toBeNull();
  });

  test('une ligne ou une conversation `server` / `hybrid` garde son épingle', () => {
    expect(messagePinAction(row({ isEncrypted: true, encryptionMode: 'server' }), clear, AT)).toBe('pin');
    expect(messagePinAction(row(), servedOnly('hybrid'), AT)).toBe('pin');
  });
});

describe('#24483 — la conversation APPRISE chiffrée, et ce que le menu en dit', () => {
  const served = { type: 'direct', encryptionMode: null, isActive: true } as const;

  test('servie sans mode mais apprise chiffrée de bout en bout, la loi la lit chiffrée', () => {
    expect(menuConversationOf(served).encryptionMode).toBeNull();
    const learned = { ...menuScope(), conversation: menuConversationOf(served, { learnedEndToEnd: true }) };
    expect(learned.conversation.encryptionMode).toBe('e2ee');
    expect(messageActionsOf(row(), learned, AT).verdicts.canReact).toBe(false);
    expect(messagePinAction(row(), learned, AT)).toBeNull();
  });

  test('la mention du menu nomme les deux gestes absents', () => {
    const ctx = { ...messageMenuContextOf(row(), { now: NOW, scope: endToEnd }), piecesLabels: true };
    expect(messageMenuItems(ctx).map((item) => item.id)).toContain('e2eeNotice');
    const said = translateMessagePieces('fr', 'message.menu.e2eeAbsent');
    expect(said).toContain('réaction');
    expect(said).toContain('épingle');
  });
});
