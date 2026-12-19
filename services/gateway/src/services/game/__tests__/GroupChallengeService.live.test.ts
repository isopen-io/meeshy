/**
 * L'AVANCÉE DU DÉFI DE GROUPE EN DIRECT (#21222, #21227) — un geste qui fait avancer le défi de la semaine prévient
 * la room de SA conversation, pour que les membres qui ont les détails ouverts relisent la semaine.
 *
 * - l'événement est une invalidation pure : la conversation et la semaine, jamais un nom, une part ou une heure ;
 * - il ne part que si la part a VRAIMENT avancé : un geste plafonné, d'un autre signal ou sans défi ne dit rien ;
 * - il part vers la room de la conversation, et nulle part ailleurs ;
 * - une panne du serveur temps réel ne retient jamais le geste compté.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { fakeGameDb, seedUser, USER, OTHER, type FakeGameDb } from './fakeGameDb';
import { GroupChallengeService } from '../GroupChallengeService';
import type { ServerEmitIO } from '../../../socketio/serverEmit';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), error: jest.fn() },
}));

const CONV = '68b000000000000000000001';
const THIRD = '68a000000000000000000003';
const NOW = new Date('2026-12-01T10:00:00Z');
const VOICE = 'axis:content.audio_message';
const MESSAGE = 'axis:content.text_message';

type Emission = { readonly room: string; readonly event: string; readonly payload: unknown };

const recordingIO = (emissions: Emission[]): ServerEmitIO =>
  ({
    to: (room: string) => ({
      emit: (event: string, payload: unknown) => {
        emissions.push({ room, event, payload });
        return true;
      },
    }),
  }) as unknown as ServerEmitIO;

const world = (options: { readonly io?: () => ServerEmitIO | null | undefined; readonly withChallenge?: boolean } = {}) => {
  const db: FakeGameDb = fakeGameDb();
  seedUser(db);
  seedUser(db, {}, OTHER);
  seedUser(db, {}, THIRD);
  db.conversation.rows.push({ id: CONV, type: 'group', isActive: true, encryptionMode: null });
  for (const [index, userId] of [USER, OTHER, THIRD].entries()) {
    db.participant.rows.push({ id: `p-${index}`, conversationId: CONV, userId, isActive: true, bannedAt: null });
  }
  if (options.withChallenge !== false) {
    db.gameGroupChallenge.rows.push({
      id: '68c000000000000000000001',
      conversationId: CONV,
      weekKey: '2026-11-30',
      templateKey: 'group-voice',
      signal: VOICE,
      partTarget: 2,
      commonTarget: 6,
      createdAt: new Date('2026-11-30T08:00:00Z'),
    });
  }
  const emissions: Emission[] = [];
  const io = options.io ?? (() => recordingIO(emissions));
  return { db, emissions, service: new GroupChallengeService(db.prisma, { emitIO: io }) };
};

describe('GroupChallengeService — l’avancée part en direct', () => {
  it('un geste qui avance prévient la room de la conversation, sans nommer personne', async () => {
    const { service, emissions } = world();
    await service.recordGesture({ userId: USER, conversationId: CONV, signal: VOICE, now: NOW });

    expect(emissions).toEqual([
      {
        room: ROOMS.conversation(CONV),
        event: SERVER_EVENTS.GROUP_CHALLENGE_PROGRESSED,
        payload: { conversationId: CONV, weekKey: '2026-11-30' },
      },
    ]);
    expect(SERVER_EVENTS.GROUP_CHALLENGE_PROGRESSED).toBe('group-challenge:progressed');
  });

  it('la charge ne porte ni identité, ni part, ni heure', async () => {
    const { service, emissions } = world();
    await service.recordGesture({ userId: USER, conversationId: CONV, signal: VOICE, now: NOW });

    const text = JSON.stringify(emissions.map((emission) => emission.payload));
    expect(text).not.toContain(USER);
    expect(Object.keys(emissions[0]?.payload as object).sort()).toEqual(['conversationId', 'weekKey']);
  });

  it('un geste plafonné ne dit rien : la part n’a pas bougé', async () => {
    const { service, emissions } = world();
    for (let i = 0; i < 4; i += 1) {
      await service.recordGesture({ userId: USER, conversationId: CONV, signal: VOICE, now: NOW });
    }
    expect(emissions).toHaveLength(2);
  });

  it('un autre signal, ou une conversation sans défi, ne dit rien', async () => {
    const withChallenge = world();
    await withChallenge.service.recordGesture({ userId: USER, conversationId: CONV, signal: MESSAGE, now: NOW });
    expect(withChallenge.emissions).toHaveLength(0);

    const without = world({ withChallenge: false });
    await without.service.recordGesture({ userId: USER, conversationId: CONV, signal: VOICE, now: NOW });
    expect(without.emissions).toHaveLength(0);
  });

  it('un serveur temps réel absent ou en panne ne retient pas le geste compté', async () => {
    const absent = world({ io: () => null });
    await absent.service.recordGesture({ userId: USER, conversationId: CONV, signal: VOICE, now: NOW });
    expect(absent.db.gameGroupChallengePart.rows).toHaveLength(1);

    const broken = world({
      io: () =>
        ({
          to: () => {
            throw new Error('socket down');
          },
        }) as unknown as ServerEmitIO,
    });
    await expect(broken.service.recordGesture({ userId: USER, conversationId: CONV, signal: VOICE, now: NOW })).resolves.toBeUndefined();
    expect(broken.db.gameGroupChallengePart.rows).toHaveLength(1);
  });
});
