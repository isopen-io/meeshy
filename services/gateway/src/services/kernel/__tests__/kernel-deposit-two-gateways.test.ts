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

describe('le jeton rendu à la demande la plus récente reste le sien', () => {
  const inProgress = { status: 409, code: 'KERNEL_DEPOSIT_IN_PROGRESS' };
  type Started = { id: string; depositToken: string };
  /** Joue `meanwhile` juste avant la prochaine écriture de la base, une seule fois. */
  const beforeNextWrite = <M extends string>(table: Record<M, (...args: never[]) => Promise<unknown>>, method: M, meanwhile: () => Promise<unknown>) => {
    const write = table[method];
    table[method] = async (...args: never[]) => {
      table[method] = write;
      await meanwhile();
      return write(...args);
    };
  };

  it.each<[string, (w: World, meanwhile: () => Promise<unknown>) => Promise<unknown>]>([
    ['pendant que la première attend sa place', async (w, meanwhile) => whileItWaits(w, meanwhile)],
    ['pendant que la première écrit sa ligne', async (w, meanwhile) => beforeNextWrite(w.prisma.kernelItem, 'create', meanwhile)],
    ['pendant que la première renouvelle un jeton vivant', async (w, meanwhile) => {
      await w.start('un');
      beforeNextWrite(w.prisma, '$transaction', meanwhile);
    }],
  ])('%s : la première s’arrête là, l’autre écrit et valide', async (_when, arrange) => {
    const w = await kernelWorld();
    const other = await w.otherGateway();
    const latest: Started[] = [];
    await arrange(w, async () => { latest.push((await other.start('un')).data); });
    expect(await w.start('un')).toMatchObject(inProgress);
    const [{ id, depositToken }] = latest as [Started];
    expect((await other.part(id, depositToken)).status).toBe(200);
    expect((await other.commit(id, depositToken)).data).toEqual({ id, state: 'DEPOSITED' });
  });

  it('l’autre prend la suite puis échoue : la première va au bout', async () => {
    const w = await kernelWorld();
    const other = await w.otherGateway();
    const { kernelItem, kernelVault } = w.prisma;
    const { updateMany, findFirst } = kernelItem;
    const { findUnique } = kernelVault;
    let second: ReturnType<typeof other.start> | undefined;
    const taken = new Promise<void>((resolve) => {
      whileItWaits(w, async () => {
        // L'autre passerelle reprend l'attente, puis reste sur sa relecture du coffre jusqu'à ce que la base lui manque.
        let fail!: () => void;
        const missing = new Promise<never>((_, reject) => { fail = () => reject(new Error('base injoignable')); });
        kernelItem.updateMany = async (args: unknown) => {
          kernelItem.updateMany = updateMany;
          const swapped = await updateMany(args);
          kernelVault.findUnique = () => { kernelVault.findUnique = findUnique; return missing; };
          resolve();
          return swapped;
        };
        second = other.start('un');
        await taken;
        beforeNextWrite(kernelItem, 'updateMany', async () => {
          kernelItem.findFirst = async (args: unknown) => {
            kernelItem.findFirst = findFirst;
            fail();
            await second;
            return findFirst(args);
          };
        });
      });
    });
    const { status, data } = await w.start('un');
    expect((await second!).status).toBe(500);
    expect(status).toBe(200);
    expect((await w.part(data.id, data.depositToken)).status).toBe(200);
  });

  it('déjà gardé par l’autre : la première le dit', async () => {
    const w = await kernelWorld();
    const other = await w.otherGateway();
    whileItWaits(w, async () => {
      const { id, depositToken } = (await other.start('un')).data;
      await other.part(id, depositToken);
      await other.commit(id, depositToken);
    });
    expect(await w.start('un')).toMatchObject({ status: 200, data: { state: 'DEPOSITED' } });
  });

  it('redemander ensuite rend un jeton neuf, comme toujours', async () => {
    const w = await kernelWorld();
    const other = await w.otherGateway();
    whileItWaits(w, () => other.start('un'));
    expect(await w.start('un')).toMatchObject(inProgress);
    const { id, depositToken } = (await w.start('un')).data;
    expect((await w.part(id, depositToken)).status).toBe(200);
  });
});
