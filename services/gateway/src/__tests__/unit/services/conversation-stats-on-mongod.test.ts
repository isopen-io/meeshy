/**
 * LES STATISTIQUES D'UNE CONVERSATION, SUR UN MONGODB RÉEL (#26457).
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import { JOIN_NOTICE_KIND } from '@meeshy/shared/utils/join-notice';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { conversationMessageStatsService as service } from '../../../services/ConversationMessageStatsService';

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const AUTHOR = id(1, 1);

describeWithMongod('les statistiques d’une conversation', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('statistiques'));
    await prisma.user.create({ data: {
      id: AUTHOR, username: 'auteur', displayName: 'Auteur', firstName: 'A', lastName: 'B', email: 'a@exemple.test', password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr',
    } as never });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Une conversation de `count` messages de l'auteur, sans ligne de statistiques. */
  const conversationOf = async (n: number, count: number): Promise<string> => {
    const conversationId = id(2, n);
    await prisma.conversation.create({ data: { id: conversationId, identifier: `fil-${n}`, type: 'group', title: `Fil ${n}` } as never });
    await prisma.participant.create({ data: { id: id(3, n), conversationId, userId: AUTHOR, type: 'user', displayName: 'Auteur', role: 'creator', permissions: {} } as never });
    await prisma.message.createMany({ data: Array.from({ length: count }, (_, m) => ({
      id: id(4 + n, m), conversationId, senderId: id(3, n), content: 'deux mots', originalLanguage: 'fr', messageType: 'text', deletedAt: null,
      createdAt: new Date(Date.parse('2026-12-20T10:00:00.000Z') + m * 1000),
    })) as never });
    return conversationId;
  };

  /** La réparation recompte elle-même la conversation : attendue DANS le recalcul partagé, elle l'attendrait en retour. */
  it('un expéditeur disparu se répare pendant un recalcul, et le recalcul se termine', async () => {
    const conversationId = await conversationOf(1, 4);
    await service.recompute(prisma, conversationId);
    const gone = id(3, 9_999);
    await prisma.message.create({ data: {
      id: id(99, 1), conversationId, senderId: gone, content: 'arrivée', originalLanguage: 'fr', messageType: 'system', messageSource: 'system', deletedAt: null,
      metadata: { kind: JOIN_NOTICE_KIND, participantId: gone, displayName: 'Parti' },
    } as never });

    await service.recomputeIfTracked(prisma, conversationId);

    expect(await prisma.message.count({ where: { conversationId } })).toBe(4);
    expect(await service.getStats(prisma, conversationId)).toMatchObject({ totalMessages: 4 });
  }, 20_000);

  type Entry = { readonly messageCount: number; readonly wordCount: number; readonly imageCount: number; readonly firstMessageAt: string; readonly lastMessageAt: string };
  const storedRow = async (conversationId: string) => {
    const row = await prisma.conversationMessageStats.findUniqueOrThrow({ where: { conversationId } });
    return { ...row, author: (row.participantStats as unknown as Record<string, Entry>)[AUTHOR], languages: row.languageDistribution as Record<string, number>, days: row.dailyActivity as Record<string, number> };
  };
  const total = (map: unknown): number => Object.values(map as Record<string, number>).reduce((sum, count) => sum + count, 0);

  it('trente messages comptés en même temps comptent tous, au total, par membre, par jour, par heure et par langue', async () => {
    const conversationId = await conversationOf(2, 2);
    await service.recompute(prisma, conversationId);

    await Promise.all(Array.from({ length: 30 }, () => service.onNewMessage(prisma, conversationId, AUTHOR, 'trois petits mots', ['image'], 'en')));

    const row = await storedRow(conversationId);
    expect(row).toMatchObject({ totalMessages: 32, totalWords: 94, imageCount: 30, textMessages: 2 });
    expect(row.author).toMatchObject({ messageCount: 32, wordCount: 94, imageCount: 30, firstMessageAt: '2026-12-20T10:00:00.000Z' });
    expect([total(row.dailyActivity), total(row.hourlyDistribution)]).toEqual([32, 32]);
    expect(row.languages).toEqual({ fr: 2, en: 30 });
  });

  it('une modification et une suppression simultanées aux envois ne rétablissent pas d’anciens compteurs', async () => {
    const conversationId = await conversationOf(3, 5);
    await service.recompute(prisma, conversationId);

    await Promise.all([
      ...Array.from({ length: 10 }, () => service.onNewMessage(prisma, conversationId, AUTHOR, 'un', [], 'fr')),
      ...Array.from({ length: 10 }, () => service.onMessageEdited(prisma, conversationId, AUTHOR, 'un', 'un deux trois')),
      ...Array.from({ length: 3 }, () => service.onMessageDeleted(prisma, conversationId, AUTHOR, 'deux mots', [])),
    ]);

    const row = await storedRow(conversationId);
    expect(row).toMatchObject({ totalMessages: 12, totalWords: 34, textMessages: 12 });
    expect(row.author).toMatchObject({ messageCount: 12, wordCount: 34 });
  });

  it('un nouvel auteur, une langue au nom inattendu et un très vieux jour se rangent sans casser la ligne', async () => {
    const conversationId = await conversationOf(4, 1);
    await service.recompute(prisma, conversationId);
    await prisma.conversationMessageStats.update({ where: { conversationId }, data: { dailyActivity: { '2020-01-01': 7 } } });
    const newcomer = id(1, 2);

    await service.onNewMessage(prisma, conversationId, newcomer, 'salut', [], 'x.y');
    await service.onNewMessage(prisma, conversationId, newcomer, 'salut', [], '$z');

    const row = await storedRow(conversationId);
    expect(row.languages).toEqual({ fr: 1, 'x.y': 1, $z: 1 });
    expect(Object.keys(row.days)).toEqual([new Date().toISOString().slice(0, 10)]);
    const entry = (row.participantStats as unknown as Record<string, Entry>)[newcomer];
    expect(entry).toEqual({ messageCount: 2, wordCount: 2, characterCount: 10, imageCount: 0, audioCount: 0, videoCount: 0, firstMessageAt: entry.firstMessageAt, lastMessageAt: entry.lastMessageAt });
    expect(entry.firstMessageAt <= entry.lastMessageAt).toBe(true);
  });

  it('retirer plus que ce qui est compté pour un membre s’arrête à zéro, et n’invente pas un membre inconnu', async () => {
    const conversationId = await conversationOf(5, 1);
    await service.recompute(prisma, conversationId);

    await service.onMessageDeleted(prisma, conversationId, AUTHOR, 'deux mots', ['image']);
    await service.onMessageDeleted(prisma, conversationId, AUTHOR, 'deux mots', ['image']);
    await service.onMessageDeleted(prisma, conversationId, id(1, 77), 'deux mots', []);
    await service.onMessageEdited(prisma, conversationId, id(1, 78), 'un', 'un deux');

    const row = await storedRow(conversationId);
    expect(row.author).toMatchObject({ messageCount: 0, wordCount: 0, imageCount: 0 });
    expect(Object.keys(row.participantStats as object)).toEqual([AUTHOR]);
  });

  it('sans ligne de statistiques, un envoi la bâtit, une modification et une suppression ne créent rien', async () => {
    const conversationId = await conversationOf(6, 3);

    await service.onMessageEdited(prisma, conversationId, AUTHOR, 'un', 'deux');
    await service.onMessageDeleted(prisma, conversationId, AUTHOR, 'un', []);
    expect(await prisma.conversationMessageStats.count({ where: { conversationId } })).toBe(0);

    await service.onNewMessage(prisma, conversationId, AUTHOR, 'deux mots', [], 'fr');
    expect(await storedRow(conversationId)).toMatchObject({ totalMessages: 3 });
  });
});
