/** Revenir à une passerelle d'avant les dépôts (#25158, C2) : rien d'en cours, rien de déposé, ou l'on n'y revient pas. */
import { kernelWorld } from './kernel-deposit-world';
import { rollbackKernelDeposits } from '../kernel-deposit-rollback';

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
