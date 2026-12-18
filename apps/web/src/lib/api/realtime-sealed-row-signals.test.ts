import { QueryClient } from '@tanstack/react-query';
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';

import { localMessage, threadOf, threadPages } from '@/test-support/thread-cache';

import { messagesQueryKey } from './messages';
import { mineOf, reactionStore } from './reaction-store';
import { seedMineFromPage } from './reactions-mine';
import { applyMessagePinnedEvent, applyMessageUnpinnedEvent } from './realtime-message-pin';
import { applyMessageReactionUpdate, isMessageReactionUpdate } from './realtime-message-reactions';
import type { Message } from './types';

/**
 * #24341 — CE QUE LA PASSERELLE ANNONCE EN CLAIR SUR UNE LIGNE CHIFFRÉE DE BOUT
 * EN BOUT N'EST JAMAIS TENU POUR VRAI. Modèle de menace : serveur compromis qui
 * fabrique la réaction ou l'épingle du correspondant. En bout en bout, ces
 * gestes voyagent en signaux chiffrés (#13142) ; leurs routes en clair
 * répondent 409. Jumelle d'Android (`ServedSignalAdmission`).
 */
const VIEWER = 'u-viewer';
const PINNED_AT = '2026-12-18T10:00:00.000Z';
const CLEAR_REGIME = { sealed: {}, held: {} };
const SEALED_REGIME = { sealed: { 'c-a': true as const }, held: {} };

const sealed = (extra: Readonly<Record<string, unknown>> = {}): Message =>
  localMessage({ id: 'm-1', senderId: 'u-other', content: '[Encrypted]', isEncrypted: true, encryptionMode: 'e2ee', ...extra } as Partial<Message>);

const clear = (extra: Readonly<Record<string, unknown>> = {}): Message => localMessage({ id: 'm-1', senderId: 'u-other', content: 'bonjour', ...extra } as Partial<Message>);

const seeded = (messages: readonly Message[]): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(messagesQueryKey('c-a'), threadPages(messages));
  return client;
};

const rowOf = (client: QueryClient): Message | undefined => threadOf(client, 'c-a')?.messages.find((m) => m.id === 'm-1');

const react = (client: QueryClient, regime: typeof CLEAR_REGIME | typeof SEALED_REGIME, partial: Readonly<Record<string, unknown>> = {}): void => {
  const payload = {
    messageId: 'm-1',
    conversationId: 'c-a',
    participantId: 'p-other',
    userId: 'u-other',
    emoji: '🔥',
    action: 'add',
    aggregation: { emoji: '🔥', count: 1, participantIds: ['p-other'] },
    timestamp: PINNED_AT,
    ...partial,
  };
  if (!isMessageReactionUpdate(payload)) throw new Error('charge invalide');
  applyMessageReactionUpdate(client, payload, VIEWER, regime);
};

const pin = { messageId: 'm-1', conversationId: 'c-a', pinnedAt: PINNED_AT, pinnedBy: 'u-other' };

const mineBefore = reactionStore.getState().mine;
afterAll(() => reactionStore.setState({ mine: mineBefore }));

beforeEach(() => {
  reactionStore.setState({ mine: {} });
});

describe('`reaction:added` en clair', () => {
  test('ne pose aucun compte sur une ligne e2ee, et la rangée garde sa référence', () => {
    const client = seeded([sealed()]);
    const before = rowOf(client);
    react(client, CLEAR_REGIME);
    expect(rowOf(client)).toBe(before);
    expect(rowOf(client)?.reactionSummary).toBeUndefined();
  });

  test('ne pose rien sur une ligne chiffrée servie SANS mode, ni sur un littéral scellé sous mode server', () => {
    const noMode = seeded([sealed({ encryptionMode: undefined })]);
    react(noMode, CLEAR_REGIME);
    expect(rowOf(noMode)?.reactionSummary).toBeUndefined();

    const literal = seeded([sealed({ encryptionMode: 'server' })]);
    react(literal, CLEAR_REGIME);
    expect(rowOf(literal)?.reactionSummary).toBeUndefined();
  });

  test('ne fabrique pas « ma réaction » : un acteur annoncé comme moi sur une ligne scellée ne bascule rien', () => {
    const client = seeded([sealed()]);
    react(client, CLEAR_REGIME, { userId: VIEWER });
    expect(mineOf('m-1')).toEqual([]);
  });

  test('ne pose rien sur un clair d’avant l’activation, dans une conversation apprise chiffrée', () => {
    const client = seeded([clear()]);
    react(client, SEALED_REGIME);
    expect(rowOf(client)?.reactionSummary).toBeUndefined();
  });

  test('une ligne server ou hybrid d’une conversation en clair reçoit toujours ses réactions', () => {
    const server = seeded([clear({ isEncrypted: true, encryptionMode: 'server' })]);
    react(server, CLEAR_REGIME);
    expect(rowOf(server)?.reactionSummary).toEqual({ '🔥': 1 });

    const hybrid = seeded([clear({ isEncrypted: true, encryptionMode: 'hybrid' })]);
    react(hybrid, CLEAR_REGIME, { userId: VIEWER });
    expect(rowOf(hybrid)?.reactionSummary).toEqual({ '🔥': 1 });
    expect(mineOf('m-1')).toEqual(['🔥']);
  });

  test('une ligne en clair d’une conversation en clair reçoit toujours ses réactions', () => {
    const client = seeded([clear()]);
    react(client, CLEAR_REGIME);
    expect(rowOf(client)?.reactionSummary).toEqual({ '🔥': 1 });
  });
});

describe('`message:pinned` / `message:unpinned` en clair', () => {
  test('n’épingle pas une ligne e2ee', () => {
    const client = seeded([sealed()]);
    const before = rowOf(client);
    applyMessagePinnedEvent(client, pin, CLEAR_REGIME);
    expect(rowOf(client)).toBe(before);
  });

  test('n’épingle aucune ligne d’une conversation apprise chiffrée', () => {
    const client = seeded([clear()]);
    applyMessagePinnedEvent(client, pin, SEALED_REGIME);
    expect(rowOf(client)?.pinnedAt).toBeUndefined();
  });

  test('ne désépingle pas non plus une ligne scellée : le serveur ne retire pas ce qu’il n’a pas le droit de poser', () => {
    const client = seeded([sealed({ pinnedAt: new Date(PINNED_AT), pinnedBy: 'u-other' })]);
    applyMessageUnpinnedEvent(client, { messageId: 'm-1', conversationId: 'c-a' }, CLEAR_REGIME);
    expect(rowOf(client)?.pinnedAt).toEqual(new Date(PINNED_AT));
  });

  test('une ligne server d’une conversation en clair prend et perd son épingle', () => {
    const client = seeded([clear({ isEncrypted: true, encryptionMode: 'server' })]);
    applyMessagePinnedEvent(client, pin, CLEAR_REGIME);
    expect(rowOf(client)?.pinnedAt).toEqual(new Date(PINNED_AT));
    applyMessageUnpinnedEvent(client, { messageId: 'm-1', conversationId: 'c-a' }, CLEAR_REGIME);
    expect(rowOf(client)?.pinnedAt).toBeUndefined();
  });
});

describe('« ma réaction » servie avec la page', () => {
  test('n’est pas amorcée depuis une ligne scellée ; une ligne en clair l’est', () => {
    seedMineFromPage(
      [sealed({ currentUserReactions: ['🔥'] }), clear({ id: 'm-2', currentUserReactions: ['👍'] })],
      {},
    );
    expect(mineOf('m-1')).toEqual([]);
    expect(mineOf('m-2')).toEqual(['👍']);
  });
});
