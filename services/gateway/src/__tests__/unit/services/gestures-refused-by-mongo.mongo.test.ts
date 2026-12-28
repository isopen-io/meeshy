/**
 * Trois gestes que la vraie base refusait en silence ou en erreur, posés à un MongoDB RÉEL (#26493).
 *
 * Un double de `prisma` accepte un filtre JSON par `path`, que le connecteur MongoDB ne connaît pas, et tient un champ
 * absent pour nul, ce que MongoDB ne fait pas : seul le vrai moteur juge ces écritures.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { resoudreSuccessionDuCreateur } from '../../../services/conversations/creatorSuccession';
import { castPollVote, closePoll, createPoll, loadPoll, type PollDeps } from '../../../services/polls/pollService';
import { retractMentionNotifications } from '../../../services/posts/retractMentionNotifications';

const OTHER_ID = '507f1f77bcf86cd799439099';

describeWithMongod('un geste enregistré l’est sur une vraie base', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('gestures'));
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const account = (username: string) =>
    prisma.user.create({ data: { username, email: `${username}@example.test`, password: 'x', firstName: username, lastName: 'A' } });

  const seat = (conversationId: string, userId: string, role: string, joinedAt: Date) =>
    prisma.participant.create({ data: { conversationId, userId, type: 'user', displayName: role, role, permissions: {}, joinedAt } });

  it('le créateur d’un groupe à deux administrateurs passe la main au premier promu ICI', async () => {
    const [creator, early, late] = [await account('creatrice'), await account('tot'), await account('tard')];
    const group = await prisma.conversation.create({ data: { identifier: 'groupe', type: 'group', title: 'Groupe', firstMessageSentAt: new Date() } });
    await seat(group.id, creator.id, 'creator', new Date('2026-01-01'));
    await seat(group.id, early.id, 'admin', new Date('2026-01-02'));
    const elected = await seat(group.id, late.id, 'admin', new Date('2026-01-03'));
    const promotion = (userId: string, conversationId: string, createdAt: Date) =>
      prisma.notification.create({ data: { userId, type: 'member_promoted', content: '', context: { conversationId }, metadata: { newRole: 'admin' }, createdAt } });
    await promotion(early.id, OTHER_ID, new Date('2026-02-01'));
    await promotion(late.id, group.id, new Date('2026-02-02'));
    await promotion(early.id, group.id, new Date('2026-02-03'));

    const succession = await resoudreSuccessionDuCreateur(prisma as never, { conversationId: group.id, sortantUserId: creator.id });

    expect(succession).toMatchObject({ kind: 'transfer', successor: { id: elected.id } });
  });

  it('un sondage fermé l’est pour tous : annoncé une fois, relu fermé, et le vote refusé', async () => {
    const voter = await account('votante');
    const group = await prisma.conversation.create({ data: { identifier: 'vote', type: 'group' } });
    const author = await seat(group.id, voter.id, 'member', new Date());
    const message = await prisma.message.create({ data: { conversationId: group.id, senderId: author.id, content: 'Sondage', originalLanguage: 'fr', deletedAt: null } });
    const closed = jest.fn();
    const deps: PollDeps = { prisma: prisma as never, emit: { voted: () => undefined, closed }, now: () => new Date() };
    const key = { conversationId: group.id, messageId: message.id };
    const poll = await createPoll(deps, { ...key, creatorParticipantId: author.id, request: { question: 'Où ?', options: ['Ici', 'Là'], multipleChoice: false, anonymous: false } as never });

    const optionIds = [poll.options[0]!.id];

    await closePoll(deps, { poll, participantId: author.id });
    await closePoll(deps, { poll, participantId: author.id });

    const reread = await loadPoll(prisma as never, key);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(reread?.closedAt).toBeInstanceOf(Date);
    expect(await castPollVote(deps, { poll: reread!, participantId: author.id, optionIds })).toMatchObject({ ok: false });
  });

  it('retirer une mention retire sa notification, et elle seule', async () => {
    const [gone, kept] = [await account('partie'), await account('restee')];
    const postId = '507f1f77bcf86cd799439011';
    const mention = (userId: string, link: { context?: object; metadata?: object }) =>
      prisma.notification.create({ data: { userId, type: 'user_mentioned', content: '', ...link } });
    const byContext = await mention(gone.id, { context: { postId } });
    const byMetadata = await mention(gone.id, { metadata: { postId } });
    const survivors = [await mention(gone.id, { context: { postId: OTHER_ID } }), await mention(kept.id, { context: { postId } })];
    const announceNotificationsRetracted = jest.fn(async (_rows: readonly { readonly id: string }[]) => undefined);
    const onError = jest.fn();

    await retractMentionNotifications({ prisma: prisma as never, postId, departedUserIds: [gone.id], announcer: { announceNotificationsRetracted } as never, onError });

    expect(onError).not.toHaveBeenCalled();
    expect(announceNotificationsRetracted.mock.calls[0]?.[0].map((row) => row.id).sort()).toEqual([byContext.id, byMetadata.id].sort());
    const left = await prisma.notification.findMany({ where: { type: 'user_mentioned' }, select: { id: true } });
    expect(left.map((row) => row.id).sort()).toEqual(survivors.map((row) => row.id).sort());
  });
});
