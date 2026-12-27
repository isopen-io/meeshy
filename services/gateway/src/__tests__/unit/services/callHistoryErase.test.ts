/**
 * Effacer le journal des appels (#8066) — POUR SOI SEULEMENT. Une ligne
 * effacée porte l'identifiant de celui qui l'a effacée
 * (`CallSession.hiddenForUserIds`) ; le journal des autres membres de la
 * conversation n'en est pas touché. On n'efface qu'un appel qu'on peut lire :
 * membre ACTIF de sa conversation, ou personne qui l'a rejoint ou y a été
 * invitée (#8468).
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: jest.fn<any>().mockResolvedValue(new Map()) }),
}));

import { CALL_HISTORY_WINDOW_MS, clearCallHistory, hideCallFromHistory, listCallHistory } from '../../../services/calls/callHistoryList';
import { callJournalWorld, type CallJournalWorld } from '../../helpers/call-journal-world';
import type { MongoDocument } from '../../helpers/mongo-where';

const USER_ID = '507f1f77bcf86cd799439022';
const HOST = '507f1f77bcf86cd799439023';
const GUEST = '507f1f77bcf86cd799439024';
const INVITED = '507f1f77bcf86cd799439025';
const GONE = '507f1f77bcf86cd799439026';
const STRANGER = '507f1f77bcf86cd799439027';
const CALL_ID = '507f1f77bcf86cd799439011';

const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms);
const HOUR = 3_600_000;

const call = (id: string, extra: MongoDocument = {}): MongoDocument => ({
  id,
  conversationId: 'c-team',
  status: 'ended',
  initiatorId: HOST,
  startedAt: ago(HOUR),
  answeredAt: ago(HOUR),
  metadata: null,
  invitedUserIds: [INVITED],
  hiddenForUserIds: [],
  conversation: {
    type: 'group',
    title: 'Équipe',
    avatar: null,
    participants: [{ userId: HOST }, { userId: USER_ID }, { userId: GONE, isActive: false }],
  },
  participants: [
    { role: 'initiator', participant: { userId: HOST } },
    { role: 'participant', participant: { userId: GUEST } },
  ],
  ...extra,
});

const journalOf = async (world: CallJournalWorld, userId: string) =>
  (await listCallHistory(world.prisma, userId, { limit: 30, filter: 'all', viewer: { userId, role: 'USER' } })).items.map((item) => item.callId);

const hiddenFor = (world: CallJournalWorld) => Object.fromEntries(world.sessions.map((session) => [session.id, session.hiddenForUserIds]));
const writes = (world: CallJournalWorld) => world.asked('callSession').filter((query) => query.method.startsWith('update'));

describe('listCallHistory', () => {
  it('ne rend jamais un appel que le lecteur a effacé de son journal', async () => {
    const world = callJournalWorld([call('kept'), call(CALL_ID, { hiddenForUserIds: [USER_ID] })]);
    expect(await journalOf(world, USER_ID)).toEqual(['kept']);
    expect(await journalOf(world, HOST)).toEqual(['kept', CALL_ID]);
  });

  it('le retire PAR IDENTIFIANT, jamais par une négation de la liste (#8294)', async () => {
    const world = callJournalWorld([call(CALL_ID, { hiddenForUserIds: [USER_ID] })]);
    await journalOf(world, USER_ID);
    const wheres = world.asked('callSession').map((query) => query.args.where);
    expect(wheres.map((where) => where?.hiddenForUserIds).filter((filter) => filter !== undefined)).toEqual([{ has: USER_ID }]);
    expect(wheres.at(-1)?.id).toEqual({ notIn: [CALL_ID] });
    expect(wheres.map((where) => where?.NOT)).toEqual(wheres.map(() => undefined));
  });
});

describe('hideCallFromHistory', () => {
  it.each([
    ['membre actif de sa conversation', USER_ID],
    ['personne qui l’a rejoint sans être membre', GUEST],
    ['personne invitée dans l’appel', INVITED],
  ])('efface l’appel pour soi : %s', async (_who, userId) => {
    const world = callJournalWorld([call(CALL_ID)]);
    expect(await journalOf(world, userId)).toEqual([CALL_ID]);
    expect(await hideCallFromHistory(world.prisma, userId, CALL_ID)).toBe('hidden');
    expect(writes(world).map((query) => query.args)).toEqual([{ where: { id: CALL_ID }, data: { hiddenForUserIds: { push: userId } } }]);
    expect(await journalOf(world, userId)).toEqual([]);
    expect(await journalOf(world, HOST)).toEqual([CALL_ID]);
  });

  it('n’écrit rien pour un appel déjà effacé', async () => {
    const world = callJournalWorld([call(CALL_ID, { hiddenForUserIds: [USER_ID] })]);
    expect(await hideCallFromHistory(world.prisma, USER_ID, CALL_ID)).toBe('hidden');
    expect(writes(world)).toEqual([]);
  });

  it.each([
    ['n’a jamais été de la conversation', STRANGER, CALL_ID],
    ['a quitté la conversation sans avoir pris part à l’appel', GONE, CALL_ID],
    ['nomme un appel qui n’existe pas', USER_ID, '507f1f77bcf86cd799439099'],
  ])('refuse, sans rien écrire, à qui %s', async (_who, userId, callId) => {
    const world = callJournalWorld([call(CALL_ID)]);
    expect(await hideCallFromHistory(world.prisma, userId, callId)).toBe('not-found');
    expect(writes(world)).toEqual([]);
  });
});

describe('clearCallHistory', () => {
  it('efface pour soi tout le journal visible (fenêtre, statuts terminaux, appels qu’on peut lire)', async () => {
    const elsewhere = { conversationId: 'c-else', conversation: { type: 'group', title: null, avatar: null, participants: [{ userId: HOST }] } };
    const world = callJournalWorld([
      ...['ended', 'missed', 'rejected', 'failed'].map((status) => call(status, { status })),
      call('ringing', { status: 'ringing' }),
      call('active', { status: 'active' }),
      call('old', { startedAt: ago(CALL_HISTORY_WINDOW_MS + HOUR) }),
      call('already', { hiddenForUserIds: [USER_ID] }),
      call('not-mine', { ...elsewhere, participants: [], invitedUserIds: [] }),
    ]);
    expect(await clearCallHistory(world.prisma, USER_ID)).toBe(4);
    expect(hiddenFor(world)).toEqual({
      ended: [USER_ID],
      missed: [USER_ID],
      rejected: [USER_ID],
      failed: [USER_ID],
      ringing: [],
      active: [],
      old: [],
      already: [USER_ID],
      'not-mine': [],
    });
    expect(await journalOf(world, USER_ID)).toEqual([]);
    expect(writes(world).map((query) => query.args.data)).toEqual([{ hiddenForUserIds: { push: USER_ID } }]);
  });

  it('n’efface rien à qui a quitté la conversation sans avoir pris part à l’appel', async () => {
    const world = callJournalWorld([call(CALL_ID)]);
    expect(await clearCallHistory(world.prisma, GONE)).toBe(0);
    expect(hiddenFor(world)).toEqual({ [CALL_ID]: [] });
  });
});
