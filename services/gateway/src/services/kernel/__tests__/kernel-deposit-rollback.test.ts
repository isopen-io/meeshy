/** Revenir à une passerelle d'avant les dépôts (#25158, C2) : rien d'en cours, rien de déposé, ou l'on n'y revient pas. */
import { itemBody, kernelWorld } from './kernel-deposit-world';
import { rollbackKernelDeposits } from '../kernel-deposit-rollback';
import { awaitingHash } from '../kernel-room';

const setup = async () => {
  const w = await kernelWorld();
  const run = (enabled = false) => rollbackKernelDeposits(w.prisma as never, {
    enabled,
    removeFiles: async (keys) => { for (const key of keys) await w.store.remove(key); },
  });
  return { ...w, run };
};

describe('le retour arrière des dépôts', () => {
  it('efface les dépôts en cours et leurs parts ; l’élément s’ajoute ensuite avec le code', async () => {
    const w = await setup();
    const { data } = await w.start('un');
    await w.part(data.id, data.depositToken);
    const session = (await w.withCode('POST', '/kernel/items', { clientItemId: 'deux', category: 'IMAGE', encryptedManifest: 'AAAA', wrappedDek: 'A'.repeat(80), cipherSize: 28, partCount: 1 })).data;
    expect(await w.run()).toEqual({ erased: 1, remaining: 0 });
    expect((await w.items()).map(({ id }) => id)).toEqual([session.id]);
    expect(w.store.files.size).toBe(0);
    const { data: again } = await w.addWithCode('un', Buffer.from('avec le code'));
    expect(again.state).toBe('COMMITTED');
    expect(await w.reread(again.id)).toBe('avec le code');
  });

  it('un élément déposé, même converti, se compte et ne s’efface pas', async () => {
    const w = await setup();
    const id = await w.deposit('un');
    const converted = await w.deposit('deux');
    await w.withCode('POST', '/kernel/deposits/convert', { items: [{ id: converted, wrappedDek: 'A'.repeat(80) }], unreadable: [] });
    expect(await w.run()).toEqual({ erased: 0, remaining: 2 });
    expect(await w.reread(id)).toBe('chiffre');
  });

  it('refuse de commencer quand la fonction est ouverte', async () => {
    const w = await setup();
    const { data } = await w.start('un');
    await expect(w.run(true)).rejects.toThrow('KERNEL_DEPOSIT_ENABLED');
    expect(await w.row(data.id)).not.toBeNull();
  });
});

/** Une passerelle d'avant l'attente de place rend la ligne telle quelle, et la valide sans toucher à ce qu'elle porte. */
describe('un ajout avec code resté en attente, repris par une passerelle plus ancienne', () => {
  const ages = [['à l’instant', 0], ['depuis longtemps', 60_000]] as const;
  const taken = async (ageMs: number) => {
    const w = await kernelWorld();
    const { id } = (await w.withCode('POST', '/kernel/items', itemBody('un'))).data;
    await w.prisma.kernelItem.update({ where: { id }, data: { depositTokenHash: awaitingHash(id, Date.now() - ageMs) } });
    await w.withCode('PUT', `/kernel/items/${id}/parts/0`, Buffer.from('chiffre'));
    return { ...w, id };
  };
  const kept = (id: string) => ({ status: 200, data: { id, state: 'COMMITTED' } });

  it.each(ages)('validé là-bas, il se redemande ici et se rend gardé, avec son contenu (attente écrite %s)', async (_when, ageMs) => {
    const w = await taken(ageMs);
    await w.prisma.kernelItem.update({ where: { id: w.id }, data: { state: 'COMMITTED', committedAt: w.now() } });
    expect(await w.withCode('POST', '/kernel/items', itemBody('un'))).toMatchObject(kept(w.id));
    expect(await w.reread(w.id)).toBe('chiffre');
    expect(await w.items()).toHaveLength(1);
  });

  it.each(ages)('validé ici, il ne porte plus aucune attente (écrite %s)', async (_when, ageMs) => {
    const w = await taken(ageMs);
    expect(await w.withCode('POST', `/kernel/items/${w.id}/commit`)).toMatchObject(kept(w.id));
    expect((await w.row(w.id))!.depositTokenHash).toBeNull();
    expect(await w.withCode('POST', '/kernel/items', itemBody('un'))).toMatchObject(kept(w.id));
  });
});
