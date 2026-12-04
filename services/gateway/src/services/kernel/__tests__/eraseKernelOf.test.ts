import { eraseKernelOf } from '../eraseKernelOf';
import { kernelPartKeys } from '../KernelVaultService';
import { fakeKernelPrisma } from './kernel-fake-prisma';

const OWNER = '64b000000000000000000001';
const OTHER = '64b000000000000000000002';

async function seedVault(prisma: ReturnType<typeof fakeKernelPrisma>, userId: string) {
  const vault = await prisma.kernelVault.create({ data: { userId, opaqueRecord: 'rec', wrappedMasterKey: 'mk' } });
  await prisma.kernelCategoryKey.create({ data: { vaultId: vault.id, category: 'IMAGE', wrappedKey: 'ck' } });
  await prisma.kernelAttemptLedger.create({ data: { vaultId: vault.id } });
  await prisma.kernelSession.create({ data: { vaultId: vault.id, userId, tokenHash: `s-${userId}` } });
  await prisma.kernelDestroyToken.create({ data: { vaultId: vault.id, userId, tokenHash: `d-${userId}` } });
  const item = await prisma.kernelItem.create({ data: { vaultId: vault.id, clientItemId: `i-${userId}`, storageKey: `kernel/${userId}/a`, partCount: 2 } });
  return { vault, item };
}

function recordingStore() {
  const removed: string[] = [];
  return { removed, store: { async remove(key: string) { removed.push(key); } } };
}

describe('eraseKernelOf — la suppression du compte emporte son coffre (#21482)', () => {
  it('efface le coffre, ses clés, son registre, ses sessions, ses jetons, ses éléments et leurs parts', async () => {
    const prisma = fakeKernelPrisma();
    const { item } = await seedVault(prisma, OWNER);
    const { removed, store } = recordingStore();

    const erased = await eraseKernelOf(prisma as never, OWNER, store);

    expect(erased).toBe(1);
    expect(removed).toEqual(kernelPartKeys({ storageKey: item.storageKey, partCount: item.partCount }));
    expect([prisma.kernelVault, prisma.kernelCategoryKey, prisma.kernelAttemptLedger, prisma.kernelSession, prisma.kernelDestroyToken, prisma.kernelItem]
      .map((table) => table.rows.length)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("ne touche pas au coffre d'un autre compte", async () => {
    const prisma = fakeKernelPrisma();
    await seedVault(prisma, OWNER);
    await seedVault(prisma, OTHER);

    await eraseKernelOf(prisma as never, OWNER, recordingStore().store);

    expect(prisma.kernelVault.rows.map((row) => row.userId)).toEqual([OTHER]);
    expect([prisma.kernelCategoryKey, prisma.kernelAttemptLedger, prisma.kernelSession, prisma.kernelDestroyToken, prisma.kernelItem]
      .map((table) => table.rows.length)).toEqual([1, 1, 1, 1, 1]);
  });

  it('sans coffre, retire quand même les sessions et jetons qui le nomment, et rend 0', async () => {
    const prisma = fakeKernelPrisma();
    await prisma.kernelSession.create({ data: { vaultId: '64b0000000000000000000ff', userId: OWNER, tokenHash: 'orphan' } });

    expect(await eraseKernelOf(prisma as never, OWNER, recordingStore().store)).toBe(0);
    expect(prisma.kernelSession.rows).toEqual([]);
  });

  it("une part que le stockage refuse d'effacer n'empêche pas l'effacement du coffre", async () => {
    const prisma = fakeKernelPrisma();
    await seedVault(prisma, OWNER);

    await eraseKernelOf(prisma as never, OWNER, { async remove() { throw new Error('bucket down'); } });

    expect(prisma.kernelVault.rows).toEqual([]);
  });
});
