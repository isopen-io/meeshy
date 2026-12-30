/**
 * Le journal des appels se filtre par TYPE et se cherche par NOM côté serveur
 * (#8203) : une seule requête au lieu de toutes les pages des 90 jours.
 *
 * Le nom cherché est celui que la ligne AFFICHE — nom du pair, puis son
 * identifiant, puis le titre de la conversation — sans accents ni casse,
 * comme la recherche locale des clients qu'elle remplace.
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: jest.fn<any>().mockResolvedValue(new Map()) }),
}));

import { listCallHistory } from '../../../services/calls/callHistoryList';
import { journalConversationsMatching } from '../../../services/calls/callHistorySearch';
import { callJournalWorld, type CallJournalWorld } from '../../helpers/call-journal-world';
import type { MongoDocument } from '../../helpers/mongo-where';

const USER_ID = '507f1f77bcf86cd799439022';
const VIEWER = { userId: USER_ID, role: 'USER' } as any;

const reader = { userId: USER_ID, user: { displayName: 'Moi', username: 'moi' } };
const peer = (userId: string, displayName: string | null, username: string) => ({ userId, user: { displayName, username, id: userId, isOnline: false } });
const thread = (type: string, title: string | null, participants: readonly MongoDocument[]) => ({ type, title, avatar: null, participants });

const CONVERSATIONS: Readonly<Record<string, MongoDocument>> = {
  'c-eloi': thread('direct', null, [reader, peer('u-eloi', 'Éloi Bâ', 'eloi_b')]),
  'c-ada': thread('direct', null, [reader, peer('u-ada', null, 'ada')]),
  'c-team': thread('group', 'Équipe produit', [reader, peer('u-eloi', 'Éloi Bâ', 'eloi_b')]),
  'c-orphan': thread('direct', 'Ancien fil', [reader]),
  'c-left': thread('direct', null, [{ ...reader, isActive: false }, peer('u-exeloi', 'Éloi Quitté', 'eloi_q')]),
};

/** Un appel par conversation, du plus récent au plus ancien ; le type est celui de `isVideo`, clé absente comprise. */
const CALLS: readonly MongoDocument[] = Object.entries(CONVERSATIONS).map(([conversationId, conversation], order) => ({
  id: `call-${conversationId}`,
  conversationId,
  status: 'ended',
  initiatorId: USER_ID,
  startedAt: new Date(Date.now() - (order + 1) * 60_000),
  metadata: null,
  conversation,
  participants: [],
}));
const VIDEO_KEYS: Readonly<Record<string, MongoDocument>> = { 'c-eloi': { isVideo: true }, 'c-ada': { isVideo: false }, 'c-team': { isVideo: null } };
const journalWorld = () => callJournalWorld(CALLS.map((call) => ({ ...call, ...VIDEO_KEYS[call.conversationId as string] })));

describe('journalConversationsMatching', () => {
  it('cherche dans les autres conversations quand l’une d’elles n’existe plus (#26888)', async () => {
    const { prisma } = journalWorld();
    const gone = 'c-ada';
    const damaged = {
      ...prisma,
      participant: {
        ...prisma.participant,
        findMany: async (args: any) => {
          if (args.select?.conversation) throw new Error('Inconsistent query result: Field conversation is required to return data, got `null` instead.');
          return prisma.participant.findMany(args);
        },
      },
      conversation: { findMany: async (args: any) => (await prisma.conversation.findMany(args)).filter((row) => row.id !== gone) },
    } as unknown as typeof prisma;
    expect(await journalConversationsMatching(damaged, USER_ID, 'ELOI')).toEqual(['c-eloi']);
    expect(await journalConversationsMatching(damaged, USER_ID, 'ada')).toEqual([]);
  });

  it('trouve le pair sans accents ni casse : « ELOI » trouve « Éloi Bâ »', async () => {
    const { prisma } = journalWorld();
    expect(await journalConversationsMatching(prisma, USER_ID, 'ELOI')).toEqual(['c-eloi']);
  });

  it('cherche aussi l’identifiant du pair, et le titre d’un groupe', async () => {
    const { prisma } = journalWorld();
    expect(await journalConversationsMatching(prisma, USER_ID, 'ada')).toEqual(['c-ada']);
    expect(await journalConversationsMatching(prisma, USER_ID, 'equipe')).toEqual(['c-team']);
  });

  it('un fil direct sans pair se nomme par son titre, comme la ligne', async () => {
    const { prisma } = journalWorld();
    expect(await journalConversationsMatching(prisma, USER_ID, 'ancien')).toEqual(['c-orphan']);
  });

  it('ne lit que les conversations dont le lecteur est membre actif', async () => {
    const world = journalWorld();
    expect(await journalConversationsMatching(world.prisma, USER_ID, 'quitté')).toEqual([]);
    expect(world.asked('participant').map((query) => query.args.where)).toEqual([
      { userId: USER_ID, isActive: true },
      { conversationId: { in: ['c-eloi', 'c-ada', 'c-orphan'] }, userId: { not: USER_ID } },
    ]);
  });
});

describe('listCallHistory — filtres serveur (#8203)', () => {
  const read = async (options: { type?: 'audio' | 'video'; q?: string }) => {
    const world = journalWorld();
    const page = await listCallHistory(world.prisma, USER_ID, { limit: 30, filter: 'all', viewer: VIEWER, ...options });
    return { page, world, callIds: page.items.map((item) => item.callId) };
  };
  const journalRead = (world: CallJournalWorld): MongoDocument => world.asked('callSession').at(-1)?.args.where ?? {};

  it('« vidéo » ne rend que les appels vidéo', async () => {
    const { world, callIds } = await read({ type: 'video' });
    expect(callIds).toEqual(['call-c-eloi']);
    expect(journalRead(world).isVideo).toBe(true);
  });

  it('« audio » garde les appels sans type enregistré, jamais les vidéos', async () => {
    const { world, callIds } = await read({ type: 'audio' });
    expect(callIds).toEqual(['call-c-ada', 'call-c-team', 'call-c-orphan']);
    expect(journalRead(world).AND).toContainEqual({ OR: [{ isVideo: { isSet: false } }, { isVideo: null }, { isVideo: false }] });
    expect(journalRead(world).NOT).toBeUndefined();
  });

  it('une recherche restreint le journal aux conversations qui portent ce nom', async () => {
    const { world, callIds } = await read({ q: 'éloi' });
    expect(callIds).toEqual(['call-c-eloi']);
    expect(journalRead(world).conversationId).toEqual({ in: ['c-eloi'] });
  });

  it('une recherche sans correspondance ne lit aucun appel', async () => {
    const { page, world } = await read({ q: 'zzz' });
    expect(world.asked('callSession')).toEqual([]);
    expect(page).toEqual({ items: [], hasMore: false, nextCursor: undefined });
  });

  it('une recherche blanche est ignorée', async () => {
    const { world, callIds } = await read({ q: '   ' });
    expect(callIds).toEqual(['call-c-eloi', 'call-c-ada', 'call-c-team', 'call-c-orphan']);
    expect(journalRead(world).conversationId).toBeUndefined();
  });
});
