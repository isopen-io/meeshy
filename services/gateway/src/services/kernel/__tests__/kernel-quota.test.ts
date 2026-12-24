/** Le quota d'un coffre (#21490) : il refuse un ajout de plus, jamais une reprise ni une lecture. */
import Fastify, { type FastifyRequest } from 'fastify';
import kernelMeRoutes from '../../../routes/me/kernel';
import type { MediaObjectStore } from '../../storage/objects/MediaObjectStore';
import { KERNEL_VAULT_QUOTA, KernelVaultService, hashKernelToken, type KernelSideEffects } from '../KernelVaultService';
import type { KernelOpaqueServer } from '../KernelOpaqueServer';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const GIB = 1024 ** 3;

async function harness() {
  const prisma = fakeKernelPrisma();
  const vault = await prisma.kernelVault.create({ data: { userId: USER, state: 'ACTIVE', epoch: 2, opaqueRecord: 'r' } });
  await prisma.kernelSession.create({ data: { tokenHash: hashKernelToken('s'), vaultId: vault.id, userId: USER, epoch: 2, expiresAt: new Date(Date.now() + 60_000) } });
  const service = new KernelVaultService({ prisma, opaque: {} as KernelOpaqueServer, effects: {} as KernelSideEffects });
  const add = (clientItemId: string) =>
    service.createItem(USER, 's', { clientItemId, category: 'IMAGE', encryptedManifest: 'AAAA', wrappedDek: sealedKey('d'), cipherSize: 28, partCount: 1 });
  const fill = (rows: number, cipherSize: number, epoch = 2) => {
    for (let n = 0; n < rows; n += 1) prisma.kernelItem.rows.push({ id: `x${n}-${epoch}`, vaultId: vault.id, clientItemId: `x${n}-${epoch}`, category: 'VIDEO', cipherSize, epoch, state: 'COMMITTED' });
  };
  const sendPart = async (itemId: string, bytes: number) => {
    const written: number[] = [];
    const app = Fastify();
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      Object.assign(request, { authContext: { isAuthenticated: true, registeredUser: { id: USER } } });
    });
    const store = { async write(_key: string, { size }: { size: number }) { written.push(size); } } as unknown as MediaObjectStore;
    await app.register(kernelMeRoutes, { opaque: {} as KernelOpaqueServer, effects: {} as KernelSideEffects, store });
    const { statusCode } = await app.inject({
      method: 'PUT', url: `/kernel/items/${itemId}/parts/0`, payload: Buffer.alloc(bytes, 1),
      headers: { 'x-kernel-session': 's', 'content-type': 'application/octet-stream' },
    });
    return { statusCode, written };
  };
  return { prisma, add, fill, sendPart };
}

const REFUSED = { code: 'QUOTA_EXCEEDED' };

describe('le quota d’un coffre', () => {
  it('refuse un élément qui dépasserait les octets du coffre', async () => {
    const h = await harness();
    h.fill(KERNEL_VAULT_QUOTA.bytes / GIB, GIB);
    await expect(h.add('un')).rejects.toMatchObject(REFUSED);
    h.prisma.kernelItem.rows.pop();
    await expect(h.add('un')).resolves.toMatchObject({ state: 'PENDING' });
  });

  it('refuse un élément de trop', async () => {
    const h = await harness();
    h.fill(KERNEL_VAULT_QUOTA.items, 65_536);
    await expect(h.add('un')).rejects.toMatchObject(REFUSED);
  });

  it('un élément déjà commencé se reprend, coffre plein', async () => {
    const h = await harness();
    const { id } = await h.add('un');
    h.fill(KERNEL_VAULT_QUOTA.items, 65_536);
    await expect(h.add('un')).resolves.toMatchObject({ id });
  });

  it('l’époque d’un coffre détruit ne compte pas', async () => {
    const h = await harness();
    h.fill(KERNEL_VAULT_QUOTA.items, 65_536, 1);
    await expect(h.add('un')).resolves.toMatchObject({ state: 'PENDING' });
  });

  it('une part ne dépasse pas la taille annoncée, que le quota a comptée', async () => {
    const h = await harness();
    const { id, cipherSize } = await h.add('un');
    expect(await h.sendPart(id, cipherSize + 1)).toEqual({ statusCode: 400, written: [] });
    expect(await h.sendPart(id, cipherSize)).toEqual({ statusCode: 200, written: [cipherSize] });
  });
});
