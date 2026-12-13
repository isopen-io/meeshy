/**
 * L'ONGLET « MANQUÉS » SE LISTE AUSSI POUR UN APPEL ANTÉRIEUR À
 * `invitedUserIds` (#22268).
 *
 * Mesuré en production le 2026-12-06 : `GET` du journal d'appels levait
 * `P2010 … PlanExecutor error during aggregation :: The argument to $size must
 * be an array, but was of type: null` sur `CallSession`, et le lecteur recevait
 * une erreur au lieu de son journal. 796 des 1 214 sessions n'ont pas la clé
 * `invitedUserIds` (antérieures au champ) : `@default([])` ne pose rien sur les
 * lignes qui le PRÉCÈDENT.
 *
 * La cause était dans `missedByReader` : `{ invitedUserIds: { isEmpty: false } }`
 * devient un `$size` sous un `$expr`, et `$size` exige un tableau. La loi en
 * CODE, elle, tolérait déjà l'absence — `isDuoCall` lit
 * `(call.invitedUserIds ?? []).length === 0`, donc une liste absente y vaut
 * vide. Le `where` disait la même chose… en jetant.
 *
 * Ces témoins passent par le double partagé `helpers/mongo-where.ts`, qui porte
 * les sémantiques MESURÉES contre `mongo:8` — clé absente ≠ clé nulle, toute
 * négation exige la clé présente, et depuis ce lot : `isEmpty` sur une liste
 * absente REFUSE la lecture. Sans cette dernière fidélité, le défaut restait
 * invisible à tout témoin (le double rendait `false` en silence) — c'est par là
 * qu'il a atteint les utilisateurs.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: jest.fn<any>().mockResolvedValue(new Map()) }),
}));

import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { listCallHistory } from '../../../services/calls/callHistoryList';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

const READER = '507f1f77bcf86cd799439022';
const CALLER = '507f1f77bcf86cd799439033';
const THIRD = '507f1f77bcf86cd799439044';
const DIRECT = '507f1f77bcf86cd7994390d1';
const GROUP = '507f1f77bcf86cd7994390e1';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

/**
 * Un appel DÉCROCHÉ que le lecteur n'a pas lancé, dont une ligne porte la clé
 * `answeredAt` (l'appel est « suivi ») et dont la ligne du lecteur ne l'a PAS :
 * la forme exacte du cas (c) de `missedByReader`. Ce qui reste à décider est la
 * forme de l'appel — duo ou groupe — et c'est `invitedUserIds` qui la dit.
 */
const answeredCall = (
  id: string,
  shape: { readonly conversationType: 'direct' | 'group'; readonly invited?: readonly string[] }
): MongoDocument => ({
  id,
  conversationId: shape.conversationType === 'direct' ? DIRECT : GROUP,
  status: 'ended',
  initiatorId: CALLER,
  startedAt: minutesAgo(Number.parseInt(id.slice(-2), 10)),
  answeredAt: minutesAgo(Number.parseInt(id.slice(-2), 10)),
  endedAt: minutesAgo(1),
  duration: 42,
  mode: 'p2p',
  endReason: null,
  bytesSent: null,
  bytesReceived: null,
  metadata: null,
  reactionCounts: null,
  hiddenForUserIds: [],
  // La clé est OMISE quand `invited` l'est : c'est la ligne d'avant le champ.
  ...(shape.invited === undefined ? {} : { invitedUserIds: [...shape.invited] }),
  participants: [
    { participant: { userId: CALLER }, answeredAt: minutesAgo(3) },
    { participant: { userId: READER } },
  ],
  conversation: {
    type: shape.conversationType,
    title: null,
    avatar: null,
    participants: [{ id: 'p-reader', userId: READER, isActive: true }],
  },
});

const projected = (row: MongoDocument): MongoDocument => {
  const { participants: _lines, conversation, ...rest } = row;
  const embedded = conversation as { type: string; title: null; avatar: null; participants: unknown[] };
  return { ...rest, conversation: { type: embedded.type, title: null, avatar: null, participants: [{ id: 'p-reader' }] } };
};

const journalPrisma = (rows: readonly MongoDocument[]) =>
  ({
    callSession: {
      findMany: jest.fn(async (args: { where: MongoDocument }) =>
        rows.filter((row) => matchesMongoWhere(row, args.where)).map(projected)
      ),
    },
    participant: { findMany: jest.fn(async () => []) },
    callParticipant: { findMany: jest.fn(async () => []) },
  }) as unknown as PrismaClient;

const missedIds = async (rows: readonly MongoDocument[]): Promise<string[]> =>
  (
    await listCallHistory(journalPrisma(rows), READER, {
      limit: 30,
      filter: 'missed',
      viewer: { userId: READER, role: 'USER' } as any,
    })
  ).items.map((item) => item.callId);

describe('le journal « manqués » et les appels antérieurs à invitedUserIds (#22268)', () => {
  it('se liste sans lever quand une session ne porte pas la clé invitedUserIds', async () => {
    await expect(missedIds([answeredCall('c01', { conversationType: 'direct' })])).resolves.toEqual([]);
  });

  it('un duo sans invités reste hors des manqués, que la clé soit absente ou vide', async () => {
    await expect(
      missedIds([
        answeredCall('c01', { conversationType: 'direct' }),
        answeredCall('c02', { conversationType: 'direct', invited: [] }),
      ])
    ).resolves.toEqual([]);
  });

  it('un duo devenu appel à plusieurs par invitation entre dans les manqués', async () => {
    await expect(
      missedIds([answeredCall('c03', { conversationType: 'direct', invited: [THIRD] })])
    ).resolves.toEqual(['c03']);
  });

  it('un appel de groupe entre dans les manqués, même sans la clé invitedUserIds', async () => {
    await expect(missedIds([answeredCall('c04', { conversationType: 'group' })])).resolves.toEqual(['c04']);
  });

  // Le double ne TRIE pas : l'ordre rendu est celui du magasin, et c'est la
  // base qui porte `orderBy` en production. Ce témoin atteste la SÉLECTION sur
  // une page mêlée, jamais le tri.
  it('les quatre formes cohabitent dans une seule lecture, et seules les deux justes sortent', async () => {
    await expect(
      missedIds([
        answeredCall('c03', { conversationType: 'direct', invited: [THIRD] }),
        answeredCall('c04', { conversationType: 'group' }),
        answeredCall('c01', { conversationType: 'direct' }),
        answeredCall('c02', { conversationType: 'direct', invited: [] }),
      ])
    ).resolves.toEqual(['c03', 'c04']);
  });
});
