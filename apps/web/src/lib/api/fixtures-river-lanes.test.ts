import { describe, expect, test } from 'bun:test';

import { RIVER_MAX_LANES, RIVER_MIN_VOICES } from '@meeshy/shared/utils/river-lanes';

import { resolveRiverGeometry } from '@/lib/river/geometry';
import { isSystemMessage } from '@/lib/view/message-badges';
import { VIEWER_ID } from './fixtures-base';
import { CONVERSATIONS, conversationById, hasOlderMessagesOf, messagesOf } from './fixtures';
import { RIVER_CONVERSATION_ID, RIVER_MESSAGES } from './fixtures-river';
import { pageOfMessages } from './messages-pages';

/**
 * LE CORPUS SERVI QUI REND LA RIVIÈRE EN COULOIRS (#5756) — option (2) du
 * plan : une SECONDE conversation de groupe, servie par le fil, à cinq voix
 * concurrentes. L'option (1) — servir `RIVER_OPENING_MESSAGES` comme page
 * plus ancienne de `c-salon-riviere` — est rejetée : 52 messages dépassent
 * la limite de page (50) et couperaient la rafale entre page 1 et page 2,
 * sans compter les invariants de `fixtures-river.test.ts`.
 *
 * Les témoins ne lisent que les API publiques du fil (`messagesOf`,
 * `conversationById`, `pageOfMessages`, `resolveRiverGeometry`) et l'adresse
 * littérale de la conversation, comme un gate navigateur navigue par
 * adresse : un corpus que `messagesOf` ne sert pas ne peut pas prouver que
 * la première capture de Rivière montrera des couloirs. `laneCount` exact
 * n'est PAS épinglé : c'est une mesure, pas une loi — seulement le plancher
 * (`RIVER_MIN_VOICES`) et le plafond (`RIVER_MAX_LANES`).
 */

const LANES_CONVERSATION_ID = 'c-riviere-couloirs';
const EXPECTED_VOICES: readonly string[] = [VIEWER_ID, 'u-amina', 'u-kwame', 'u-fatou', 'u-bruno'];

describe('messagesOf(c-riviere-couloirs) — le corpus servi en une page', () => {
  test('sert un corpus non vide, ≤ 50 messages, ids uniques, conversationId exact, createdAt strictement croissants', () => {
    const served = messagesOf(LANES_CONVERSATION_ID);
    expect(served.length).toBeGreaterThanOrEqual(5);
    expect(served.length).toBeLessThanOrEqual(50);
    expect(new Set(served.map((m) => m.id)).size).toBe(served.length);
    expect(served.every((m) => m.conversationId === LANES_CONVERSATION_ID)).toBe(true);
    for (let i = 1; i < served.length; i += 1) {
      const previous = served[i - 1];
      const current = served[i];
      expect(previous).toBeDefined();
      expect(current).toBeDefined();
      expect(current?.createdAt.getTime() ?? 0).toBeGreaterThan(previous?.createdAt.getTime() ?? 0);
    }
  });

  test('cinq voix distinctes en ≤ 10 minutes, sans avis système ni message supprimé', () => {
    const served = messagesOf(LANES_CONVERSATION_ID);
    expect(served.length).toBeGreaterThanOrEqual(5);
    const distinctVoices = new Set(served.map((m) => m.senderId));
    expect([...distinctVoices].sort()).toEqual([...EXPECTED_VOICES].sort());
    const times = served.map((m) => m.createdAt.getTime());
    expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(10 * 60 * 1000);
    expect(served.every((m) => !isSystemMessage(m))).toBe(true);
    expect(served.every((m) => m.deletedAt === undefined)).toBe(true);
  });

  test('une réponse croisée : replyToId vers un message plus ancien d’une autre voix, présent dans le corpus servi', () => {
    const served = messagesOf(LANES_CONVERSATION_ID);
    const replies = served.filter((m) => m.replyToId !== undefined);
    expect(replies.length).toBeGreaterThanOrEqual(1);
    const crossed = replies.find((reply) => {
      const target = served.find((m) => m.id === reply.replyToId);
      return target !== undefined && target.senderId !== reply.senderId && target.createdAt.getTime() < reply.createdAt.getTime();
    });
    expect(crossed).toBeDefined();
  });
});

describe('la géométrie du corpus SERVI rend des couloirs', () => {
  test('layout lanes, cinq voix, laneCount entre le plancher et le plafond, serializationReason null', () => {
    const geometry = resolveRiverGeometry(messagesOf(LANES_CONVERSATION_ID), VIEWER_ID);
    expect(geometry.layout).toBe('lanes');
    expect(geometry.voiceCount).toBe(5);
    expect(geometry.laneCount).toBeGreaterThanOrEqual(RIVER_MIN_VOICES);
    expect(geometry.laneCount).toBeLessThanOrEqual(RIVER_MAX_LANES);
    expect(geometry.serializationReason).toBeNull();
  });

  test('la réponse croisée produit un connecteur entre deux couloirs distincts', () => {
    const served = messagesOf(LANES_CONVERSATION_ID);
    const geometry = resolveRiverGeometry(served, VIEWER_ID);
    const crossing = geometry.connectors.find((connector) => connector.fromLaneIndex !== connector.toLaneIndex);
    expect(crossing).toBeDefined();
    const fromMessage = served.find((m) => m.id === crossing?.fromMessageId);
    expect(fromMessage?.replyToId).toBe(crossing?.toMessageId);
    const servedIds = new Set(served.map((m) => m.id));
    expect(servedIds.has(crossing?.fromMessageId ?? '')).toBe(true);
    expect(servedIds.has(crossing?.toMessageId ?? '')).toBe(true);
  });
});

describe('la conversation servie est un groupe éligible, sans historique plus ancien', () => {
  test('conversationById : groupe, memberCount >= 5, hors CONVERSATIONS ; hasOlderMessagesOf false', () => {
    const conversation = conversationById(LANES_CONVERSATION_ID);
    expect(conversation).toBeDefined();
    expect(conversation?.type).toBe('group');
    expect(conversation?.memberCount ?? 0).toBeGreaterThanOrEqual(5);
    expect(conversation?.participants.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(CONVERSATIONS.some((c) => c.id === LANES_CONVERSATION_ID)).toBe(false);
    expect(hasOlderMessagesOf(LANES_CONVERSATION_ID)).toBe(false);
  });
});

describe('page 1 (limit: 50) contient tout le corpus', () => {
  test('pageOfMessages sur messagesOf : mêmes ids dans le même ordre, hasOlder false, nextCursor null', () => {
    const served = messagesOf(LANES_CONVERSATION_ID);
    expect(served.length).toBeGreaterThanOrEqual(5);
    const page = pageOfMessages(served, { limit: 50 });
    expect(page.messages.map((m) => m.id)).toEqual(served.map((m) => m.id));
    expect(page.hasOlder).toBe(false);
    expect(page.nextCursor).toBeNull();
  });
});

describe('bords du corpus servi', () => {
  test('un seul jour calendaire, et jamais aboveMaximum', () => {
    const served = messagesOf(LANES_CONVERSATION_ID);
    expect(served.length).toBeGreaterThanOrEqual(5);
    const days = new Set(served.map((m) => new Date(m.createdAt).toDateString()));
    expect(days.size).toBe(1);
    const geometry = resolveRiverGeometry(served, VIEWER_ID);
    expect(geometry.serializationReason).not.toBe('aboveMaximum');
  });
});

describe('invariants préservés', () => {
  test('c-salon-riviere inchangé : les 40 messages, sans historique', () => {
    expect(messagesOf(RIVER_CONVERSATION_ID)).toHaveLength(RIVER_MESSAGES.length);
    expect(hasOlderMessagesOf(RIVER_CONVERSATION_ID)).toBe(false);
  });

  test('id inconnu : repli actuel inchangé', () => {
    expect(messagesOf('c-inconnue')).toEqual([]);
    expect(hasOlderMessagesOf('c-inconnue')).toBe(false);
    expect(conversationById('c-inconnue')).toBeUndefined();
  });
});
