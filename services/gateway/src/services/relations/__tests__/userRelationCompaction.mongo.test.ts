/**
 * #14405 — le `{ set }` sur la liste composite `RelationTransition[]` sous
 * Prisma 6, sur un MongoDB RÉEL : `moveTo` (via `lowerGrant`) et le
 * rattrapage `compactUserRelationTransitions` en dépendent pour chaque
 * écriture. Aucun double ne prouve que le client accepte ce `set` ; un
 * refus ferait échouer ces témoins avant tout déploiement.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { compactUserRelationTransitions } from '../compactUserRelationTransitions';
import { lowerGrant } from '../userRelationWriter';

const at = (iso: string): Date => new Date(iso);
const passage = (actorId: string, from: string, to: string, iso: string) => ({
  actorId, from, to, at: at(iso), cause: 'explicit',
});

describeWithMongod('compaction des historiques sur Mongo réel', () => {
  let replicaSet: ReplicaSet;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
  }, 60_000);

  afterAll(async () => {
    await replicaSet?.stop();
  });

  it('lowerGrant remplace l’historique par le set compacté et grave la baisse', async () => {
    const prisma = realPrisma(replicaSet.url('user_relation_compaction_lower'));
    const low = '5f0000000000000000000001';
    const high = '5f0000000000000000000002';
    try {
      await prisma.userRelation.create({
        data: {
          userLowId: low, userHighId: high, grantedByLow: 'FRIEND', grantedByHigh: 'FRIEND',
          levelSince: at('2026-10-05T10:00:00Z'), origin: 'request',
          transitions: [
            passage(low, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
            passage(high, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
            passage(low, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
            passage(high, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
            passage(low, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
            passage(high, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
            passage(low, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
            passage(high, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
            passage(low, 'PUBLIC', 'FRIEND', '2026-10-05T10:00:00Z'),
            passage(high, 'PUBLIC', 'FRIEND', '2026-10-05T10:00:00Z'),
          ],
        },
      });

      const outcome = await lowerGrant(prisma, {
        actorId: low, otherId: high, level: 'PUBLIC',
        at: at('2026-10-06T10:00:00Z'), cooldownUntil: at('2026-11-05T10:00:00Z'),
      });

      expect(outcome).toBe('lowered');
      const row = await prisma.userRelation.findUnique({ where: { userLowId_userHighId: { userLowId: low, userHighId: high } } });
      expect(row?.grantedByLow).toBe('PUBLIC');
      expect(row?.grantedByHigh).toBe('FRIEND');
      expect(row?.transitions).toEqual([
        passage(low, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
        passage(high, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
        passage(low, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
        passage(high, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
        passage(high, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
        passage(high, 'PUBLIC', 'FRIEND', '2026-10-05T10:00:00Z'),
        passage(low, 'FRIEND', 'PUBLIC', '2026-10-06T10:00:00Z'),
      ]);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('le rattrapage compacte par set, ne rien écrit à blanc, puis se rejoue sans effet', async () => {
    const prisma = realPrisma(replicaSet.url('user_relation_compaction_backfill'));
    const low = '5f0000000000000000000011';
    const high = '5f0000000000000000000012';
    const uncompacted = [
      passage(low, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(high, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(low, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
      passage(high, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
      passage(low, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
      passage(high, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
      passage(low, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
      passage(high, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
    ];
    const compacted = [
      passage(low, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(high, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(low, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
      passage(high, 'PUBLIC', 'CLOSE', '2026-10-03T10:00:00Z'),
      passage(low, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
      passage(high, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
    ];
    try {
      await prisma.userRelation.create({
        data: {
          userLowId: low, userHighId: high, grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC',
          levelSince: at('2026-10-04T10:00:00Z'), origin: 'request', transitions: uncompacted,
        },
      });
      const read = () => prisma.userRelation.findUnique({ where: { userLowId_userHighId: { userLowId: low, userHighId: high } } });

      expect(await compactUserRelationTransitions(prisma, { dryRun: true, batchSize: 1 })).toEqual({
        scanned: 1, compacted: 1, alreadyCompacted: 0,
      });
      expect((await read())?.transitions).toEqual(uncompacted);

      expect(await compactUserRelationTransitions(prisma, { dryRun: false, batchSize: 1 })).toEqual({
        scanned: 1, compacted: 1, alreadyCompacted: 0,
      });
      expect((await read())?.transitions).toEqual(compacted);

      expect(await compactUserRelationTransitions(prisma, { dryRun: false, batchSize: 1 })).toEqual({
        scanned: 1, compacted: 0, alreadyCompacted: 1,
      });
      expect((await read())?.transitions).toEqual(compacted);
    } finally {
      await prisma.$disconnect();
    }
  });
});
