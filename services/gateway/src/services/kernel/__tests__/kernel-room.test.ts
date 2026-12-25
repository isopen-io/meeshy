/** La place d'un coffre quand plusieurs lignes la demandent ensemble (#25158) : jamais plus que le plafond, et jamais personne quand il reste de la place. */
import { idAfter, keepIfRoom, requireRoom, type KernelRoom } from '../kernel-room';
import { fakeKernelPrisma } from './kernel-fake-prisma';

const FULL = new Error('plein');
const idOf = (n: number) => n.toString(16).padStart(24, '0');

function harness(limit: { items: number; bytes?: number }) {
  const prisma = fakeKernelPrisma();
  const removed: string[] = [];
  const room: KernelRoom = { where: { vaultId: 'v' }, limit: { bytes: Infinity, ...limit }, full: async () => FULL };
  const write = (n: number, cipherSize = 1) => {
    const row = { id: idOf(n), vaultId: 'v', clientItemId: `x${n}`, cipherSize, storageKey: `k${n}`, partCount: 1, state: 'PENDING' };
    prisma.kernelItem.rows.push(row);
    return row;
  };
  const keep = (row: ReturnType<typeof write>) =>
    keepIfRoom(prisma as never, row, { rooms: async () => [room], removeFiles: async (keys) => { removed.push(...keys); } }).then(() => true, (error) => { expect(error).toBe(FULL); return false; });
  const left = () => prisma.kernelItem.rows.map(({ id }) => Number.parseInt(id, 16)).sort((a, b) => a - b);
  return { prisma, room, removed, write, keep, left };
}

describe('la place', () => {
  it('les premières dans l’ordre des identifiants restent, les autres se retirent avec leurs parts', async () => {
    const h = harness({ items: 5 });
    [1, 2, 3].forEach((n) => h.write(n));
    const asked = [14, 11, 13, 12].map((n) => h.write(n));
    expect(await Promise.all(asked.map(h.keep))).toEqual([false, true, false, true]);
    expect(h.left()).toEqual([1, 2, 3, 11, 12]);
    expect(h.removed.sort()).toEqual(['k13/0', 'k14/0']);
  });

  it('une ligne trop grosse ne ferme pas la place à celle qui la suit', async () => {
    const h = harness({ items: 10, bytes: 4 });
    const asked = [h.write(1, 2), h.write(2, 4), h.write(3, 2)];
    expect(await Promise.all(asked.map(h.keep))).toEqual([true, false, true]);
    expect(h.left()).toEqual([1, 3]);
  });

  it('deux qui attendent derrière une ligne admise plus loin : la dernière renonce, l’autre prend la place', async () => {
    const h = harness({ items: 5 });
    [1, 2, 3, 99].forEach((n) => h.write(n));
    const asked = [h.write(11), h.write(12)];
    expect(await Promise.all(asked.map(h.keep))).toEqual([true, false]);
    expect(h.left()).toEqual([1, 2, 3, 11, 99]);
  });

  it('une ligne validée pendant l’attente reste', async () => {
    const h = harness({ items: 1 });
    h.write(1);
    const row = h.write(2);
    row.state = 'COMMITTED';
    expect(await h.keep(row)).toBe(false);
    expect(h.left()).toEqual([1, 2]);
    expect(h.removed).toEqual([]);
  });

  it('avant d’écrire : refuse ce qui ne tiendrait pas, sans compter la ligne remplacée, et dit le dernier identifiant', async () => {
    const h = harness({ items: 2 });
    h.write(7, 3);
    h.write(5, 1);
    await expect(requireRoom(h.prisma as never, [h.room], 1)).rejects.toBe(FULL);
    await expect(requireRoom(h.prisma as never, [h.room], 1, idOf(5))).resolves.toBe(idOf(7));
    await expect(requireRoom(fakeKernelPrisma() as never, [h.room], 1)).resolves.toBeNull();
  });

  it('un identifiant neuf passe après ceux en place, même tirés par une horloge en avance', () => {
    const ahead = `e${'0'.repeat(23)}`;
    const ids = [null, idOf(1), ahead].map(idAfter);
    ids.forEach((id) => expect(id).toMatch(/^[a-f0-9]{24}$/));
    expect(ids[1]! > idOf(1)).toBe(true);
    expect(ids[2]! > ahead).toBe(true);
    expect(idAfter(ids[2]!) > ids[2]!).toBe(true);
  });
});
