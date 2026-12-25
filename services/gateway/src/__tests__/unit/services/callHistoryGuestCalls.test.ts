/**
 * L'historique des appels montre aussi les appels où l'on était INVITÉ sans
 * être membre de la conversation (#8468).
 *
 * Une personne invitée dans un appel en cours (#8433) le rejoint par une
 * participation INACTIVE (`role: 'call-guest'`) : elle n'est pas membre de la
 * conversation. Le journal ne listait que les appels des conversations dont le
 * lecteur est membre ACTIF — l'invité ne retrouvait pas l'appel qu'il avait
 * passé. Il le retrouve désormais, sans rien apprendre de la conversation :
 * ni son titre, ni son avatar, ni ses membres hors de l'appel.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }),
}));

import { clearCallHistory, hideCallFromHistory, listCallHistory } from '../../../services/calls/callHistoryList';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { callJournalWorld } from '../../helpers/call-journal-world';
import type { MongoDocument } from '../../helpers/mongo-where';

const HOST = '507f1f77bcf86cd799439011';
const MEMBER = '507f1f77bcf86cd799439012';
const GUEST = '507f1f77bcf86cd799439013';
const STRANGER = '507f1f77bcf86cd799439014';

type Conversation = { id: string; type: string; title: string | null; avatar: string | null; members: readonly string[] };
type Call = {
  id: string;
  conversationId: string;
  initiatorId: string;
  status: string;
  startedAt: Date;
  answeredAt: Date | null;
  joined: readonly string[];
  invitedUserIds?: readonly string[];
  hiddenForUserIds?: string[];
};

const SECRET_GROUP: Conversation = {
  id: 'conv-group',
  type: 'group',
  title: 'Projet confidentiel',
  avatar: 'https://cdn/secret.png',
  members: [HOST, MEMBER],
};
const DUO: Conversation = { id: 'conv-duo', type: 'direct', title: null, avatar: null, members: [HOST, MEMBER] };

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

const member = (userId: string): MongoDocument => ({
  userId,
  user: { id: userId, username: userId, displayName: `Membre ${userId.slice(-2)}`, avatar: null, phoneNumber: '+33600000000', isOnline: false },
});

/** Les lignes ne portent pas la clé `answeredAt` : ces appels ne sont pas suivis (#18242 B-1). */
const callDocument = ({ joined, ...call }: Call, conversations: readonly Conversation[]): MongoDocument => {
  const { type, title, avatar, members } = conversations.find((conv) => conv.id === call.conversationId) as Conversation;
  return {
    ...call,
    mode: 'sfu',
    metadata: null,
    conversation: { type, title, avatar, participants: members.map(member) },
    participants: joined.map((userId) => ({ participant: { userId, displayName: `Joint ${userId.slice(-2)}`, avatar: null, user: null } })),
  };
};

const prismaOver = (calls: readonly Call[], conversations: readonly Conversation[] = [SECRET_GROUP, DUO]) =>
  callJournalWorld(calls.map((call) => callDocument(call, conversations))).prisma;

const journal = async (prisma: PrismaClient, userId: string) =>
  (await listCallHistory(prisma, userId, { limit: 30, filter: 'all', viewer: { userId, role: 'USER' } as never })).items;

const groupCallWithGuest = (overrides: Partial<Call> = {}): Call => ({
  id: 'call-1',
  conversationId: SECRET_GROUP.id,
  initiatorId: HOST,
  status: 'ended',
  startedAt: minutesAgo(10),
  answeredAt: minutesAgo(9),
  joined: [HOST, GUEST],
  invitedUserIds: [GUEST],
  ...overrides,
});

describe('l’historique des appels d’un invité qui n’est pas membre (#8468)', () => {
  it('l’invité qui a rejoint retrouve l’appel, reçu', async () => {
    const items = await journal(prismaOver([groupCallWithGuest()]), GUEST);
    expect(items.map((i) => [i.callId, i.direction])).toEqual([['call-1', 'incoming']]);
  });

  it('l’invité qui n’a pas décroché le retrouve, manqué', async () => {
    const items = await journal(prismaOver([groupCallWithGuest({ joined: [HOST, MEMBER] })]), GUEST);
    expect(items.map((i) => [i.callId, i.direction])).toEqual([['call-1', 'missed']]);
  });

  it('ne lui montre ni le titre ni l’avatar de la conversation', async () => {
    const [item] = await journal(prismaOver([groupCallWithGuest()]), GUEST);
    expect(item.conversationTitle).toBeNull();
    expect(item.conversationAvatar).toBeNull();
  });

  it('ne lui nomme que les personnes de l’appel, jamais un membre qui n’y était pas', async () => {
    const [item] = await journal(prismaOver([groupCallWithGuest()]), GUEST);
    expect(item.peer).toBeNull();
    expect(item.participants.map((p) => p.userId)).toEqual([HOST]);
  });

  it('dans un appel de duo, ne lui sert pas l’autre membre comme pair, avec son numéro', async () => {
    const [item] = await journal(prismaOver([groupCallWithGuest({ conversationId: DUO.id })]), GUEST);
    expect(item.peer).toBeNull();
    expect(item.conversationType).toBe('group');
    expect(JSON.stringify(item)).not.toContain('+33600000000');
  });

  it('un membre du même duo, lui, lit l’autre membre comme pair, avec son numéro', async () => {
    const [item] = await journal(prismaOver([groupCallWithGuest({ conversationId: DUO.id })]), MEMBER);
    expect(item.peer).toMatchObject({ userId: HOST, phoneNumber: '+33600000000' });
  });

  it('les membres gardent le titre de leur conversation', async () => {
    const [item] = await journal(prismaOver([groupCallWithGuest()]), MEMBER);
    expect(item.conversationTitle).toBe('Projet confidentiel');
  });

  it('une personne ni membre, ni invitée, ni jointe ne voit rien', async () => {
    expect(await journal(prismaOver([groupCallWithGuest()]), STRANGER)).toEqual([]);
  });

  it('l’invité peut effacer l’appel de son journal, et le vider', async () => {
    const calls = [groupCallWithGuest(), groupCallWithGuest({ id: 'call-2', startedAt: minutesAgo(20) })];
    const prisma = prismaOver(calls);
    expect(await hideCallFromHistory(prisma, GUEST, 'call-1')).toBe('hidden');
    expect((await journal(prisma, GUEST)).map((i) => i.callId)).toEqual(['call-2']);
    expect(await clearCallHistory(prisma, GUEST)).toBe(1);
    expect(await journal(prisma, GUEST)).toEqual([]);
  });

  it('une personne étrangère à l’appel ne peut pas l’effacer — même réponse qu’un id inexistant', async () => {
    expect(await hideCallFromHistory(prismaOver([groupCallWithGuest()]), STRANGER, 'call-1')).toBe('not-found');
  });
});
