/**
 * #16711 — le balayage horaire rattrape les sorties de salon perdues : chaque
 * passe confie une fournée de communautés privées au rattrapage, avec le
 * gestionnaire Socket.IO résolu à la passe, et reprend la suivante où la
 * précédente s'est arrêtée. Une panne du rattrapage n'arrête pas le balayage.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

type Pass = { readonly after: string | null; readonly take: number; readonly now: Date; readonly mode: string };
const reconcilePrivateCommunitySalons = jest.fn<(deps: unknown, pass: Pass) => Promise<{ next: string | null; lingering: number }>>();
jest.mock('../conversations/communitySalonReconciliation', () => ({
  SALON_RECONCILIATION_COMMUNITIES: 50,
  salonReconciliationModeOf: (value: string | undefined) => (value === 'apply' ? 'apply' : 'count'),
  reconcilePrivateCommunitySalons: (deps: unknown, pass: Pass) => reconcilePrivateCommunitySalons(deps, pass),
}));

const closeLinksOfOrphanedSalons = jest.fn(async () => []);
jest.mock('../conversations/orphanedSalonLinks', () => ({
  closeLinksOfOrphanedSalons: () => closeLinksOfOrphanedSalons(),
}));

import { ExpiredShareLinksCleanupService } from '../ExpiredShareLinksCleanupService';

const NOW = new Date('2026-11-29T01:00:00Z');

function emptyPrisma(): PrismaClient {
  return {
    conversationShareLink: { findMany: jest.fn(async () => []), updateMany: jest.fn(async () => ({ count: 0 })) },
    participant: { findMany: jest.fn(async () => []), groupBy: jest.fn(async () => []) },
  } as unknown as PrismaClient;
}

describe('le balayage horaire rattrape les sorties de salon perdues (#16711)', () => {
  beforeEach(() => reconcilePrivateCommunitySalons.mockReset());

  it('passe la fournée suivante au rattrapage, avec le gestionnaire résolu à la passe', async () => {
    const handler = { getManager: () => null };
    reconcilePrivateCommunitySalons
      .mockResolvedValueOnce({ next: 'c50', lingering: 0 })
      .mockResolvedValueOnce({ next: null, lingering: 0 })
      .mockResolvedValueOnce({ next: 'c50', lingering: 0 });
    const prisma = emptyPrisma();
    const service = new ExpiredShareLinksCleanupService(prisma, { now: () => NOW, resolveSalonExitHandler: () => handler });

    await service.cleanup();
    await service.cleanup();
    await service.cleanup();

    const passes = reconcilePrivateCommunitySalons.mock.calls;
    expect(passes[0][0]).toEqual({ prisma, socketIOHandler: handler });
    expect(passes.map(([, pass]) => pass.after)).toEqual([null, 'c50', null]);
    expect(passes[0][1]).toEqual({ after: null, take: 50, now: NOW, mode: 'count' });
  });

  it('une panne du rattrapage garde le curseur et n’arrête pas le balayage', async () => {
    reconcilePrivateCommunitySalons
      .mockResolvedValueOnce({ next: 'c50', lingering: 0 })
      .mockRejectedValueOnce(new Error('mongo down'))
      .mockResolvedValueOnce({ next: null, lingering: 0 });
    const service = new ExpiredShareLinksCleanupService(emptyPrisma(), { now: () => NOW });

    await service.cleanup();
    await expect(service.cleanup()).resolves.toBeDefined();
    await service.cleanup();

    expect(reconcilePrivateCommunitySalons.mock.calls.map(([, pass]) => pass.after)).toEqual([null, 'c50', 'c50']);
  });

  it('n’écrit qu’en mode apply, posé explicitement', async () => {
    reconcilePrivateCommunitySalons.mockResolvedValue({ next: null, lingering: 0 });
    await new ExpiredShareLinksCleanupService(emptyPrisma(), { now: () => NOW, salonReconciliationMode: 'apply' }).cleanup();
    expect(reconcilePrivateCommunitySalons.mock.calls[0][1].mode).toBe('apply');
  });
});
