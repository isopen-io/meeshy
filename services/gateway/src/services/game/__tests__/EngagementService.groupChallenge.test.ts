/**
 * LE DÉFI DE GROUPE BRANCHÉ SUR LES GESTES (#21145) — un message, un vocal ou une réaction CRÉDITÉ dans une
 * conversation avance la part de son auteur au défi retenu par ce groupe ; un geste que les gardes contre
 * l'entre-soi refusent n'avance rien.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals';
import { DEFAULT_ENGAGEMENT_SCALE } from '@meeshy/shared/types/engagement-scale';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { ServerEmitIO } from '../../../socketio/serverEmit';
import { EngagementService } from '../../engagement/EngagementService';
import { fakeGameDb, seedUser, USER, OTHER, type FakeGameDb } from './fakeGameDb';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../notifications/notification-service-registry', () => ({
  getSharedNotificationService: () => ({ createNotification: jest.fn().mockResolvedValue(undefined) }),
}));
jest.mock('../../notifications/NotificationService', () => ({ NotificationService: jest.fn() }));

const CONV = '68b000000000000000000001';
const THIRD = '68a000000000000000000003';
/** Un samedi : la semaine du groupe est celle du lundi 2026-10-05. */
const FROZEN_NOW = new Date('2026-10-10T12:00:00.000Z');

beforeAll(() => {
  jest.useFakeTimers({
    now: FROZEN_NOW,
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
});
afterAll(() => {
  jest.useRealTimers();
});

const service = (db: FakeGameDb) =>
  new EngagementService(db.prisma, { scale: { current: async () => DEFAULT_ENGAGEMENT_SCALE }, emitIO: () => undefined });

const group = (members: readonly string[], signal = 'axis:content.text_message', templateKey = 'group-messages') => {
  const db = fakeGameDb();
  seedUser(db, { engagementScore: 500 });
  seedUser(db, {}, OTHER);
  seedUser(db, {}, THIRD);
  db.conversation.rows.push({ id: CONV, type: 'group', isActive: true, encryptionMode: null });
  for (const [index, userId] of members.entries()) {
    db.participant.rows.push({ id: `p-${index}`, conversationId: CONV, userId, isActive: true, bannedAt: null });
  }
  db.gameGroupChallenge.rows.push({
    id: '68c000000000000000000001', conversationId: CONV, weekKey: '2026-10-05', templateKey, signal, partTarget: 20, commonTarget: 40,
  });
  return db;
};

const partOf = (db: FakeGameDb, userId = USER) => db.gameGroupChallengePart.rows.find((row) => row.userId === userId)?.count ?? 0;

describe('EngagementService — le défi de groupe compte les gestes crédités', () => {
  it('un message crédité dans le groupe avance la part de son auteur', async () => {
    const db = group([USER, OTHER, THIRD]);

    expect(await service(db).recordActivity(USER, 'content.text_message', { conversationId: CONV })).toBe(true);

    expect(partOf(db)).toBe(1);
  });

  it('une réaction n’avance pas un défi de messages ; elle avance un défi de réactions', async () => {
    const messages = group([USER, OTHER, THIRD]);
    await service(messages).recordActivity(USER, 'tool.reaction', { conversationId: CONV });
    expect(partOf(messages)).toBe(0);

    const reactions = group([USER, OTHER, THIRD], 'axis:tool.reaction', 'group-reactions');
    await service(reactions).recordActivity(USER, 'tool.reaction', { conversationId: CONV });
    expect(partOf(reactions)).toBe(1);
  });

  it('un geste que les gardes contre l’entre-soi refusent n’avance rien', async () => {
    const db = group([USER]);

    expect(await service(db).recordActivity(USER, 'content.text_message', { conversationId: CONV })).toBe(false);

    expect(db.gameGroupChallengePart.rows).toHaveLength(0);
  });

  it('le serveur temps réel du service atteint le défi : le groupe apprend son avancée (#21222)', async () => {
    const db = group([USER, OTHER, THIRD]);
    const emitted: { room: string; event: string; payload: unknown }[] = [];
    const io = {
      to: (room: string) => ({ emit: (event: string, payload: unknown) => emitted.push({ room, event, payload }) }),
    } as unknown as ServerEmitIO;
    const wired = new EngagementService(db.prisma, { scale: { current: async () => DEFAULT_ENGAGEMENT_SCALE }, emitIO: () => io });

    await wired.recordActivity(USER, 'content.text_message', { conversationId: CONV });

    expect(emitted).toContainEqual({
      room: ROOMS.conversation(CONV),
      event: SERVER_EVENTS.GROUP_CHALLENGE_PROGRESSED,
      payload: { conversationId: CONV, weekKey: '2026-10-05' },
    });
  });

  it('un geste hors de toute conversation n’avance aucun défi', async () => {
    const db = group([USER, OTHER, THIRD]);

    await service(db).recordActivity(USER, 'content.text_message');

    expect(db.gameGroupChallengePart.rows).toHaveLength(0);
  });
});
