/**
 * Audit #19573/#19574 — test d'attaque : le recalcul « un seul en vol » se mord
 * la queue quand la lecture tombe sur un expéditeur orphelin.
 *
 * Chemin de production : `MaintenanceService.cleanupEmptyMessages` →
 * `recomputeIfTracked(C)` → `recompute(C)` [en vol] → `withOrphanedSenderRepair`
 * → `repairOrphanedMessageSenders` (efface l'avis d'arrivée orphelin) →
 * `recomputeConversationAfterRepair(C)` → `recomputeIfTracked(C)` → `recompute(C)`
 * → `singleFlight` rend la promesse EN VOL… qui attend la réparation qui l'attend.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { conversationMessageStatsService } from '../../../services/ConversationMessageStatsService';

const CONV = '507f1f77bcf86cd7994390c1';
const ORPHAN = '507f1f77bcf86cd7994390c2';
const NOTICE = '507f1f77bcf86cd7994390c3';

const trackedRow = {
  id: 'row', conversationId: CONV, totalMessages: 3, totalWords: 3, totalCharacters: 9, textMessages: 3,
  imageCount: 0, audioCount: 0, videoCount: 0, fileCount: 0, locationCount: 0, linkCount: 0,
  participantStats: {}, dailyActivity: {}, hourlyDistribution: {}, languageDistribution: {}, updatedAt: new Date(),
};

function makePrisma() {
  let orphanStillThere = true;
  const findMany = jest.fn<any>().mockImplementation(async () => {
    if (orphanStillThere) {
      throw new Error('Inconsistent query result: Field sender is required to return data, got `null` instead.');
    }
    return [];
  });
  const aggregateRaw = jest.fn<any>().mockImplementation(async ({ pipeline }: any) => {
    const stages = pipeline as Array<Record<string, any>>;
    if (stages.some((s) => s.$group)) {
      return orphanStillThere ? [{ _id: { conversationId: { $oid: CONV }, senderId: { $oid: ORPHAN } } }] : [];
    }
    if (stages[0]?.$match?.messageSource === 'system') {
      return [{ _id: { $oid: NOTICE }, metadata: { kind: 'member-joined', participantId: ORPHAN, displayName: 'X' } }];
    }
    return [];
  });
  const deleteMany = jest.fn<any>().mockImplementation(async () => {
    orphanStillThere = false;
    return { count: 1 };
  });
  return {
    conversationMessageStats: {
      findUnique: jest.fn<any>().mockResolvedValue(trackedRow),
      upsert: jest.fn<any>().mockImplementation(async (args: any) => ({ ...trackedRow, ...args.update })),
    },
    message: { findMany, aggregateRaw, deleteMany },
    conversation: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    participant: { create: jest.fn<any>() },
  };
}

const settlesWithin = (p: Promise<unknown>, ms: number) =>
  Promise.race([p.then(() => 'settled', () => 'settled'), new Promise((r) => setTimeout(() => r('HUNG'), ms))]);

describe('audit #19574 — recomputeIfTracked sur une conversation à expéditeur orphelin', () => {
  it('se termine (la réparation imbriquée ne peut pas attendre le recalcul qui l’attend)', async () => {
    const prisma = makePrisma();
    const outcome = await settlesWithin(conversationMessageStatsService.recomputeIfTracked(prisma as never, CONV), 3000);
    expect(outcome).toBe('settled');
  }, 10_000);

  it('un recalcul suivant de la même conversation n’hérite pas d’une promesse éternelle', async () => {
    const prisma = makePrisma();
    await settlesWithin(conversationMessageStatsService.recomputeIfTracked(prisma as never, 'f'.repeat(24)), 3000);
    const fresh = makePrisma();
    const outcome = await settlesWithin(conversationMessageStatsService.recompute(fresh as never, CONV), 3000);
    expect(outcome).toBe('settled');
  }, 10_000);
});
