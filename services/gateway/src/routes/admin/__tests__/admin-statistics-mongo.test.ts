/**
 * Les statistiques d'administration et la table des duos de stickers, posées à un MongoDB RÉEL (#26491).
 *
 * Prisma refuse `not: null` sur une colonne obligatoire et `isSet` sur une colonne `Json` : la requête part, le moteur
 * la rejette, la route rend 500. Un double de `prisma` accepte n'importe quel filtre ; seul le vrai moteur le juge.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

jest.mock('../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../services/CacheStore') as object),
  getCacheStore: () => ({ get: async () => null, set: async () => undefined, del: async () => undefined }),
}));

import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { resolveSystemLanguageVariants } from '../../../jobs/broadcast-recipients';
import { publishedStickerCombinations } from '../../../services/packs/stickerPackCombinations';
import { languagesRoutes } from '../languages';
import { messagesRoutes } from '../messages';
import { systemRankingsRoutes } from '../system-rankings';

const CRITERIA = {
  users: [
    'messages_sent', 'reactions_given', 'reactions_received', 'replies_received', 'mentions_received', 'mentions_sent',
    'conversations_joined', 'communities_created', 'share_links_created', 'files_shared', 'reports_sent',
    'reports_received', 'friend_requests_sent', 'friend_requests_received', 'calls_initiated', 'call_participations',
    'most_referrals_via_affiliate', 'most_referrals_via_sharelinks', 'most_contacts', 'most_tracking_links_created',
    'most_tracking_link_clicks',
  ],
  conversations: ['message_count', 'member_count', 'reaction_count', 'files_shared', 'call_count', 'recent_activity'],
  messages: ['most_reactions', 'most_replies', 'most_mentions'],
  links: ['tracking_links_most_visited', 'tracking_links_most_unique', 'share_links_most_used', 'share_links_most_unique_sessions'],
} as const;

describeWithMongod('les statistiques d’administration répondent sur une vraie base', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('statistics'));
    const alice = await prisma.user.create({ data: { username: 'alice', email: 'alice@example.test', password: 'x', firstName: 'Alice', lastName: 'A', systemLanguage: 'fr' } });
    const conversation = await prisma.conversation.create({ data: { identifier: 'salon', type: 'group', title: 'Salon' } });
    const seat = await prisma.participant.create({ data: { conversationId: conversation.id, userId: alice.id, type: 'user', displayName: 'Alice', permissions: {} } });
    await prisma.message.create({ data: { conversationId: conversation.id, senderId: seat.id, content: 'Bonjour', originalLanguage: 'fr', messageType: 'image', deletedAt: null } });

    app = Fastify({ logger: false });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', async (request: { authContext?: unknown }) => {
      request.authContext = { isAuthenticated: true, registeredUser: { id: alice.id, role: 'ADMIN', username: 'alice' } };
    });
    await app.register(messagesRoutes, { prefix: '/messages' });
    await app.register(languagesRoutes, { prefix: '/languages' });
    await app.register(systemRankingsRoutes);
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const dataOf = async (url: string) => {
    const response = await app.inject({ method: 'GET', url });
    return { status: response.statusCode, data: response.json().data };
  };

  it('messages : le compte et le plus gros expéditeur', async () => {
    const { status, data } = await dataOf('/messages/stats');
    expect(status).toBe(200);
    expect(data.topSenders).toEqual([expect.objectContaining({ username: 'alice', messageCount: 1 })]);
  });

  it('langues : chaque compte sous la langue de son interface', async () => {
    const { status, data } = await dataOf('/languages/stats');
    expect(status).toBe(200);
    expect(JSON.stringify(data)).toContain('"fr"');
  });

  it.each(Object.entries(CRITERIA).flatMap(([entity, criteria]) => criteria.map((criterion) => [entity, criterion] as const)))(
    'classement %s par %s',
    async (entity, criterion) => {
      const { status, data } = await dataOf(`/ranking?entityType=${entity}&criterion=${criterion}&period=all`);
      expect({ status, criterion: data?.criterion }).toEqual({ status: 200, criterion });
    },
  );

  it('le classement par messages envoyés nomme l’expéditrice', async () => {
    const { data } = await dataOf('/ranking?entityType=users&criterion=messages_sent&period=all');
    expect(data.rankings).toHaveLength(1);
  });

  it('diffusion : une langue visée atteint chacune de ses écritures', async () => {
    await prisma.user.create({ data: { username: 'bob', email: 'bob@example.test', password: 'x', firstName: 'Bob', lastName: 'B', systemLanguage: 'fr-FR' } });
    await prisma.user.create({ data: { username: 'eve', email: 'eve@example.test', password: 'x', firstName: 'Eve', lastName: 'E', systemLanguage: 'en' } });
    const variants = await resolveSystemLanguageVariants(prisma as never, ['fr']);
    expect([...variants].sort()).toEqual(['fr', 'fr-FR']);
  });

  it('duos de stickers : seuls les paquets approuvés qui en déclarent sont lus, champ absent ou nul compris', async () => {
    const pack = { name: 'P', description: 'd', author: 'a', submitterId: '507f1f77bcf86cd799439011', status: 'approved' };
    await prisma.$runCommandRaw({
      insert: 'StickerPack',
      documents: [
        { ...pack, slug: 'sans-champ' },
        { ...pack, slug: 'champ-nul', combinations: null },
        { ...pack, slug: 'declare', combinations: [] },
        { ...pack, slug: 'en-attente', status: 'pending', combinations: [] },
      ].map((document) => ({ ...document, submitterId: { $oid: document.submitterId }, installCount: 0, createdAt: { $date: '2026-12-25T00:00:00Z' } })),
    });
    const read = jest.spyOn(prisma.stickerPack, 'findMany');
    await expect(publishedStickerCombinations(prisma as never)).resolves.toEqual({ version: 1, combinations: [] });
    const packs = await (read.mock.results[0]!.value as Promise<readonly { slug: string }[]>);
    expect(packs.map(({ slug }) => slug)).toEqual(['declare']);
  });
});
