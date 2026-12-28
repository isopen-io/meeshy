/**
 * Le balayage du Kernel (#21490, #25158) : la ligne d'abord, sous condition, les fichiers ensuite.
 * Rien de validé, ni de repris, entre la lecture et l'effacement ne perd son contenu.
 */
import { KERNEL_DEPOSIT_SWEEP_GRACE_MS, KERNEL_PENDING_ITEM_TTL_MS, sweepKernel } from '../kernel-sweep';
import { fakeKernelPrisma } from './kernel-fake-prisma';

const NOW = new Date('2026-12-24T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const STALE = ago(KERNEL_PENDING_ITEM_TTL_MS + 1);
const EXPIRED = ago(KERNEL_DEPOSIT_SWEEP_GRACE_MS + 1);

function harness() {
  const prisma = fakeKernelPrisma();
  const removed: string[] = [];
  const item = async (clientItemId: string, data: Record<string, unknown> = {}) => {
    await prisma.kernelItem.create({ data: { vaultId: 'v', clientItemId, storageKey: `kernel/v/${clientItemId}`, partCount: 2, createdAt: STALE, ...data } });
  };
  const deposit = (clientItemId: string, data: Record<string, unknown> = {}) =>
    item(clientItemId, { depositKeyId: 'k', depositTokenHash: 'jeton-1', depositExpiresAt: EXPIRED, ...data });
  /** Ce qu'une autre requête écrit entre la lecture du balayage et son effacement. */
  const meanwhile = (clientItemId: string, change: Record<string, unknown>) => {
    const read = prisma.kernelItem.findMany;
    prisma.kernelItem.findMany = async (args: any) => {
      const rows = await read(args);
      Object.assign(prisma.kernelItem.rows.find((row) => row.clientItemId === clientItemId)!, change);
      return rows;
    };
  };
  const sweep = (removeFiles?: (keys: readonly string[]) => Promise<void>) =>
    sweepKernel(prisma as never, { now: NOW, removeFiles: removeFiles ?? (async (keys) => { removed.push(...keys); }) });
  const left = () => prisma.kernelItem.rows.map((row) => row.clientItemId);
  return { prisma, item, deposit, meanwhile, sweep, removed, left };
}

describe('le balayage du Kernel', () => {
  it('efface un ajout avec code abandonné depuis plus de 24 h, et ses parts', async () => {
    const h = harness();
    await h.item('vieux');
    await h.item('jeune', { createdAt: ago(KERNEL_PENDING_ITEM_TTL_MS - 1000) });
    await h.item('gardé', { state: 'COMMITTED' });
    await h.item('déposé', { state: 'DEPOSITED' });
    expect(await h.sweep()).toMatchObject({ pendingItems: 1 });
    expect(h.left()).toEqual(['jeune', 'gardé', 'déposé']);
    expect(h.removed).toEqual(['kernel/v/vieux/0', 'kernel/v/vieux/1']);
  });

  it('efface un dépôt dont le jeton a expiré depuis une heure, jamais un dépôt vivant, même ancien', async () => {
    const h = harness();
    await h.deposit('expiré', { createdAt: ago(2 * KERNEL_DEPOSIT_SWEEP_GRACE_MS) });
    await h.deposit('à peine expiré', { depositExpiresAt: ago(1000) });
    await h.deposit('repris', { depositExpiresAt: new Date(NOW.getTime() + 60_000) });
    await h.sweep();
    expect(h.left()).toEqual(['à peine expiré', 'repris']);
    expect(h.removed).toEqual(['kernel/v/expiré/0', 'kernel/v/expiré/1']);
  });

  it('un élément validé entre la lecture et l’effacement reste entier', async () => {
    const h = harness();
    await h.item('validé');
    h.meanwhile('validé', { state: 'COMMITTED' });
    expect(await h.sweep()).toMatchObject({ pendingItems: 0 });
    expect(h.left()).toEqual(['validé']);
    expect(h.removed).toEqual([]);
  });

  it('un dépôt dont le jeton est renouvelé entre les deux reste entier', async () => {
    const h = harness();
    await h.deposit('repris');
    h.meanwhile('repris', { depositTokenHash: 'jeton-2' });
    await h.sweep();
    expect(h.left()).toEqual(['repris']);
    expect(h.removed).toEqual([]);
  });

  it('un élément en échec ne retient pas les autres', async () => {
    const h = harness();
    await h.item('a');
    await h.item('b');
    const seen: string[] = [];
    await h.sweep(async (keys) => {
      if (keys[0].includes('/a/')) throw new Error('stockage muet');
      seen.push(...keys);
    });
    expect(seen).toEqual(['kernel/v/b/0', 'kernel/v/b/1']);
  });

  it('efface les sessions d’ouverture expirées, garde les vivantes', async () => {
    const h = harness();
    await h.prisma.kernelSession.create({ data: { tokenHash: 'morte', expiresAt: ago(1) } });
    await h.prisma.kernelSession.create({ data: { tokenHash: 'vivante', expiresAt: new Date(NOW.getTime() + 1) } });
    expect(await h.sweep()).toMatchObject({ sessions: 1 });
    expect(h.prisma.kernelSession.rows.map((row) => row.tokenHash)).toEqual(['vivante']);
  });
});
