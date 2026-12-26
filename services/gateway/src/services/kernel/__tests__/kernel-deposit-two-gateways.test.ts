/**
 * Le même élément demandé deux fois, par deux passerelles (#25158) : une demande
 * qui attend encore sa place ne défait rien de ce que l'autre a obtenu.
 */
import { itemBody, kernelWorld } from './kernel-deposit-world';

type World = Awaited<ReturnType<typeof kernelWorld>>;

/** Dès que la ligne de la demande est écrite, sa prochaine lecture du coffre laisse passer `meanwhile`, puis aboutit ou échoue. */
function whileItWaits(w: World, meanwhile: () => Promise<unknown>, { broken = false } = {}) {
  const { kernelItem, kernelVault } = w.prisma;
  const { create } = kernelItem;
  const { findUnique, findFirst } = kernelVault;
  const once = <T>(read: (args: unknown) => Promise<T>) => async (args: unknown): Promise<T> => {
    Object.assign(kernelVault, { findUnique, findFirst });
    await meanwhile();
    if (broken) throw new Error('base injoignable');
    return read(args);
  };
  kernelItem.create = async (args: unknown) => {
    kernelItem.create = create;
    const row = await create(args);
    Object.assign(kernelVault, { findUnique: once(findUnique), findFirst: once(findFirst) });
    return row;
  };
}

describe('une demande qui échoue ne retire que sa propre attente', () => {
  it('le dépôt admis entre-temps par l’autre passerelle va à son terme, parts comprises', async () => {
    const w = await kernelWorld();
    const other = await w.otherGateway();
    let admitted: { id: string; depositToken: string } | undefined;
    whileItWaits(w, async () => {
      admitted = (await other.start('un')).data;
      expect((await other.part(admitted!.id, admitted!.depositToken)).status).toBe(200);
    }, { broken: true });
    expect((await w.start('un')).status).toBe(500);
    expect(await other.commit(admitted!.id, admitted!.depositToken)).toMatchObject({ status: 200, data: { state: 'DEPOSITED' } });
    expect(await w.reread(admitted!.id)).toBe('chiffre');
  });

  it('l’ajout avec code admis entre-temps aussi', async () => {
    const w = await kernelWorld();
    const other = await w.otherGateway();
    let id = '';
    whileItWaits(w, async () => {
      id = (await other.withCode('POST', '/kernel/items', itemBody('un'))).data.id;
      expect((await other.withCode('PUT', `/kernel/items/${id}/parts/0`, Buffer.from('chiffre'))).status).toBe(200);
    }, { broken: true });
    expect((await w.withCode('POST', '/kernel/items', itemBody('un'))).status).toBe(500);
    expect(await other.withCode('POST', `/kernel/items/${id}/commit`)).toMatchObject({ status: 200, data: { state: 'COMMITTED' } });
    expect(await w.reread(id)).toBe('chiffre');
  });

  it('sans autre demande, il ne reste rien', async () => {
    const w = await kernelWorld();
    whileItWaits(w, async () => undefined, { broken: true });
    expect((await w.start('un')).status).toBe(500);
    expect(await w.items()).toEqual([]);
  });
});
