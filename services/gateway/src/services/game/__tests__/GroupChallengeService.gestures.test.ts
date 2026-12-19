/**
 * LE COMPTE DES GESTES DU DÉFI DE GROUPE (#21145, tranche 3 de #17380) — un geste qui compte pour le défi de la
 * semaine fait avancer la part de son auteur, plafonnée par la loi, et l'avancée du groupe.
 *
 * - seul le signal du défi RETENU cette semaine compte, dans SA conversation ;
 * - la part de chacun est plafonnée : l'excédent de l'un ne finit pas la part des autres ;
 * - l'avancée servie ne nomme ni ne date personne : le total, ma part, la cible, fini ou non, et le signe ;
 * - le défi fini, chaque contributeur reçoit le même signe ; celui qui n'a rien fait n'en reçoit pas.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { fakeGameDb, seedUser, USER, OTHER, type FakeGameDb } from './fakeGameDb';
import { GroupChallengeService } from '../GroupChallengeService';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }), error: jest.fn() },
}));

const CONV = '68b000000000000000000001';
const ELSEWHERE = '68b000000000000000000002';
const THIRD = '68a000000000000000000003';
const NOW = new Date('2026-12-01T10:00:00Z');
const NEXT_WEEK = new Date('2026-12-08T10:00:00Z');

const VOICE = 'axis:content.audio_message';
const MESSAGE = 'axis:content.text_message';

const world = () => {
  const db: FakeGameDb = fakeGameDb();
  seedUser(db);
  seedUser(db, {}, OTHER);
  seedUser(db, {}, THIRD);
  db.conversation.rows.push({ id: CONV, type: 'group', isActive: true, encryptionMode: null });
  for (const [index, userId] of [USER, OTHER, THIRD].entries()) {
    db.participant.rows.push({ id: `p-${index}`, conversationId: CONV, userId, isActive: true, bannedAt: null });
  }
  db.gameGroupChallenge.rows.push({
    id: '68c000000000000000000001',
    conversationId: CONV,
    weekKey: '2026-11-30',
    templateKey: 'group-voice',
    signal: VOICE,
    partTarget: 3,
    commonTarget: 6,
    createdAt: new Date('2026-11-30T08:00:00Z'),
  });
  return { db, service: new GroupChallengeService(db.prisma) };
};

const gestures = async (service: GroupChallengeService, userId: string, times: number, signal = VOICE, now = NOW): Promise<void> => {
  for (let i = 0; i < times; i += 1) {
    await service.recordGesture({ userId, conversationId: CONV, signal, now });
  }
};

describe('GroupChallengeService — le compte des gestes', () => {
  it('un geste du signal retenu avance la part de son auteur et le total du groupe', async () => {
    const { service } = world();
    await gestures(service, USER, 2);

    const week = await service.week({ userId: USER, conversationId: CONV, now: NOW });
    expect(week.progress).toEqual({ total: 2, mine: 2, commonTarget: 6, done: false, sign: false });

    const theirs = await service.week({ userId: OTHER, conversationId: CONV, now: NOW });
    expect(theirs.progress).toEqual({ total: 2, mine: 0, commonTarget: 6, done: false, sign: false });
  });

  it('un geste d’un autre signal, ou dans une autre conversation, ne compte pas', async () => {
    const { db, service } = world();
    await gestures(service, USER, 3, MESSAGE);
    await service.recordGesture({ userId: USER, conversationId: ELSEWHERE, signal: VOICE, now: NOW });

    expect(db.gameGroupChallengePart.rows).toHaveLength(0);
    expect((await service.week({ userId: USER, conversationId: CONV, now: NOW })).progress?.total).toBe(0);
  });

  it('la part de chacun est plafonnée : l’excédent d’un seul ne finit pas le défi', async () => {
    const { db, service } = world();
    await gestures(service, USER, 9);

    expect(db.gameGroupChallengePart.rows[0]?.count).toBe(3);
    expect((await service.week({ userId: USER, conversationId: CONV, now: NOW })).progress).toEqual({
      total: 3,
      mine: 3,
      commonTarget: 6,
      done: false,
      sign: false,
    });
  });

  it('fini par deux membres, le défi donne le même signe à chaque contributeur, et aucun à celui qui n’a rien fait', async () => {
    const { service } = world();
    await gestures(service, USER, 3);
    await gestures(service, OTHER, 3);

    const mine = await service.week({ userId: USER, conversationId: CONV, now: NOW });
    const theirs = await service.week({ userId: OTHER, conversationId: CONV, now: NOW });
    const idle = await service.week({ userId: THIRD, conversationId: CONV, now: NOW });

    expect(mine.progress).toEqual({ total: 6, mine: 3, commonTarget: 6, done: true, sign: true });
    expect(theirs.progress).toEqual(mine.progress);
    expect(idle.progress).toEqual({ total: 6, mine: 0, commonTarget: 6, done: true, sign: false });
  });

  it('le défi de la semaine passée ne reçoit plus rien, et la semaine sans défi ne sert aucune avancée', async () => {
    const { db, service } = world();
    await gestures(service, USER, 2, VOICE, NEXT_WEEK);

    expect(db.gameGroupChallengePart.rows).toHaveLength(0);
    expect((await service.week({ userId: USER, conversationId: CONV, now: NEXT_WEEK })).progress).toBeNull();
  });

  it('ce qui est gardé et servi ne nomme ni ne date personne', async () => {
    const { db, service } = world();
    await gestures(service, OTHER, 2);

    expect(db.gameGroupChallengePart.rows[0]).toMatchObject({ challengeId: '68c000000000000000000001', userId: OTHER, count: 2 });
    const served = JSON.stringify(await service.week({ userId: USER, conversationId: CONV, now: NOW }));
    expect(served).not.toContain(OTHER);
    expect(served).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it('le défi qui exige le clair (langue) n’est jamais avancé par un geste d’axe', async () => {
    const { db, service } = world();
    db.gameGroupChallenge.rows[0] = { ...db.gameGroupChallenge.rows[0]!, templateKey: 'group-prism', signal: 'foreign-language-message', partTarget: 5, commonTarget: 10 };

    await gestures(service, USER, 2, MESSAGE);
    expect(await service.awaitedSignal(CONV, NOW)).toBe('foreign-language-message');
    expect(db.gameGroupChallengePart.rows).toHaveLength(0);
  });

  it('sans défi retenu, aucun signal n’est attendu', async () => {
    const { service } = world();
    expect(await service.awaitedSignal(CONV, NEXT_WEEK)).toBeNull();
    expect(await service.awaitedSignal(CONV, NOW)).toBe(VOICE);
  });
});
