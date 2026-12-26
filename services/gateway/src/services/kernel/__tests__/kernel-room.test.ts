/** La place d'un coffre quand plusieurs lignes la demandent ensemble (#25158) : jamais plus que le plafond, et jamais personne quand il reste de la place. */
const mockLog = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
jest.mock('../../../utils/logger-enhanced', () => ({ enhancedLogger: { child: () => mockLog, ...mockLog } }));

import { admitItem, awaitingHash, isAwaitingRoom, requireRoom, withdrawItem, type KernelRoom } from '../kernel-room';
import { fakeKernelPrisma } from './kernel-fake-prisma';

const FULL = new Error('plein');
const ASK_AGAIN = { code: 'UNAVAILABLE', details: { retryAfter: 2 } };
const idOf = (n: number) => n.toString(16).padStart(24, '0');

function harness(limit: { items: number; bytes?: number }) {
  const prisma = fakeKernelPrisma();
  const removed: string[] = [];
  const room: KernelRoom = { where: { vaultId: 'v' }, limit: { bytes: Infinity, ...limit }, full: async () => FULL };
  const write = (n: number, cipherSize: number, depositTokenHash: string | null) => {
    const row = { id: idOf(n), vaultId: 'v', clientItemId: `x${n}`, cipherSize, storageKey: `k${n}`, partCount: 1, state: 'PENDING', depositTokenHash };
    prisma.kernelItem.rows.push(row);
    return row;
  };
  const admitted = (n: number, cipherSize = 1) => write(n, cipherSize, null);
  /** `ageMs` : depuis combien de temps elle attend. */
  const awaiting = (n: number, cipherSize = 1, ageMs = 0) => ({ ...write(n, cipherSize, awaitingHash(`h${n}`, Date.now() - ageMs)) });
  const decide = (row: ReturnType<typeof awaiting>) =>
    admitItem(prisma as never, row as never, { tokenHash: `h${row.clientItemId}`, rooms: async () => [room], withdraw: () => withdrawItem(prisma as never, row, async (keys) => { removed.push(...keys); }) });
  const admit = (row: ReturnType<typeof awaiting>) =>
    decide(row).then((item) => item !== null, (error) => { expect(error).toBe(FULL); return false; });
  const left = () => prisma.kernelItem.rows.map(({ id }) => Number.parseInt(id, 16)).sort((a, b) => a - b);
  return { prisma, room, removed, admitted, awaiting, admit, decide, left };
}

describe('la place', () => {
  it('les premières dans l’ordre des identifiants sont admises, les autres se retirent avec leurs parts', async () => {
    const h = harness({ items: 5 });
    [1, 2, 3].forEach((n) => h.admitted(n));
    const asked = [14, 11, 13, 12].map((n) => h.awaiting(n));
    expect(await Promise.all(asked.map(h.admit))).toEqual([false, true, false, true]);
    expect(h.left()).toEqual([1, 2, 3, 11, 12]);
    expect(h.prisma.kernelItem.rows.some((row) => isAwaitingRoom(row as never))).toBe(false);
    expect(h.removed.sort()).toEqual(['k13/0', 'k14/0']);
  });

  it('ce qui est admis garde sa place, quel que soit son identifiant', async () => {
    const h = harness({ items: 5 });
    [91, 92, 93, 94].forEach((n) => h.admitted(n));
    const asked = [1, 2, 3].map((n) => h.awaiting(n));
    expect(await Promise.all(asked.map(h.admit))).toEqual([true, false, false]);
    expect(h.left()).toEqual([1, 91, 92, 93, 94]);
  });

  it('une ligne trop grosse ne ferme pas la place à celle qui la suit', async () => {
    const h = harness({ items: 10, bytes: 4 });
    const asked = [h.awaiting(1, 2), h.awaiting(2, 4), h.awaiting(3, 2)];
    expect(await Promise.all(asked.map(h.admit))).toEqual([true, false, true]);
    expect(h.left()).toEqual([1, 3]);
  });

  it('une ligne attend la décision de celle qui la suit, et refuse si celle-ci a été admise', async () => {
    const h = harness({ items: 1 });
    const later = h.awaiting(9);
    const answer = h.admit(h.awaiting(1));
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(h.left()).toEqual([1, 9]);
    h.prisma.kernelItem.rows.find(({ id }: { id: string }) => id === later.id)!.depositTokenHash = 'admise';
    expect(await answer).toBe(false);
    expect(h.left()).toEqual([9]);
  });

  describe('la dernière place, demandée par une ligne que personne ne décide : on n’attend pas sans fin, et « plein » ne se dit pas (#26564)', () => {
    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => { jest.useRealTimers(); });
    const outcome = (answer: Promise<unknown>) => answer.then(() => 'libre', (error) => error);

    it('avant d’écrire : la demande recommencera', async () => {
      const h = harness({ items: 1 });
      h.awaiting(9);
      const answer = outcome(requireRoom(h.prisma as never, [h.room], 1));
      await jest.advanceTimersByTimeAsync(5_000);
      expect(await answer).toMatchObject(ASK_AGAIN);
    });

    it('une fois écrite : elle se retire, et la demande recommencera', async () => {
      const h = harness({ items: 1 });
      h.awaiting(9);
      const answer = outcome(h.decide(h.awaiting(1)));
      await jest.advanceTimersByTimeAsync(5_000);
      expect(await answer).toMatchObject(ASK_AGAIN);
      expect(h.left()).toEqual([9]);
    });

    it.each([['avant d’écrire', false], ['une fois écrite', true]])('%s : ce qui est admis entre-temps remplit le coffre, et « plein » se dit', async (_when, written) => {
      const h = harness({ items: 1 });
      const other = h.awaiting(9);
      const answer = outcome(written ? h.decide(h.awaiting(1)) : requireRoom(h.prisma as never, [h.room], 1));
      await jest.advanceTimersByTimeAsync(2_700);
      h.prisma.kernelItem.rows.find(({ id }) => id === other.id)!.depositTokenHash = null;
      await jest.advanceTimersByTimeAsync(2_300);
      expect(await answer).toBe(FULL);
    });
  });

  describe('une ligne qui ne se retire pas : la base a refusé (#26564)', () => {
    beforeEach(() => { mockLog.error.mockClear(); });
    const BROKEN = new Error('connection refused');
    const stuck = (h: ReturnType<typeof harness>, row: ReturnType<ReturnType<typeof harness>['awaiting']>) =>
      admitItem(h.prisma as never, row as never, { tokenHash: null, rooms: async () => [h.room], withdraw: async () => { throw BROKEN; } });
    const logged = (id: string) => expect(mockLog.error.mock.calls).toEqual([['kernel item not withdrawn', expect.objectContaining({ message: BROKEN.message }), { itemId: id }]]);

    it('refusée : l’appelant reçoit le refus, jamais la panne, que le journal garde', async () => {
      const h = harness({ items: 1 });
      h.admitted(5);
      const row = h.awaiting(1);
      await expect(stuck(h, row)).rejects.toBe(FULL);
      logged(row.id);
    });

    it('devancée : l’appelant relit, comme si elle s’était retirée', async () => {
      const h = harness({ items: 1 });
      h.awaiting(1);
      const row = h.awaiting(9);
      expect(await stuck(h, row)).toBeNull();
      logged(row.id);
    });
  });

  describe('une ligne qui en remplace une autre (#26565)', () => {
    const FILES = new Error('stockage injoignable');
    const replace = (h: ReturnType<typeof harness>, row: object, old: object, removeFiles: (keys: readonly string[]) => Promise<void>) =>
      admitItem(h.prisma as never, row as never, { tokenHash: null, rooms: async () => [h.room], withdraw: () => withdrawItem(h.prisma as never, row as never, async () => undefined), replaced: { item: old as never, removeFiles } });

    it('prend sa place et son identifiant ; ses parts partent ensuite, et leur panne n’est pas un refus', async () => {
      mockLog.error.mockClear();
      const h = harness({ items: 1 });
      const old = { ...h.admitted(5), depositSeal: null };
      h.prisma.kernelItem.rows[0]!.depositSeal = null;
      const row = h.awaiting(9);
      expect(await replace(h, row, old, async () => { expect(h.left()).toEqual([9]); throw FILES; })).toMatchObject({ id: row.id, clientItemId: old.clientItemId, depositTokenHash: null });
      expect(h.prisma.kernelItem.rows).toEqual([expect.objectContaining({ id: row.id, clientItemId: old.clientItemId })]);
      expect(mockLog.error.mock.calls).toEqual([['kernel parts of a replaced item not removed', expect.objectContaining({ message: FILES.message }), { itemId: old.id }]]);
    });

    it('celle d’avant a changé depuis : elle reste, avec ses parts, et l’appelant relit', async () => {
      const h = harness({ items: 1 });
      const old = { ...h.admitted(5), depositSeal: 'lu' };
      h.prisma.kernelItem.rows[0]!.depositSeal = 'autre';
      const removed = jest.fn();
      expect(await replace(h, h.awaiting(9), old, removed)).toBeNull();
      expect(h.left()).toEqual([5]);
      expect(removed).not.toHaveBeenCalled();
    });
  });

  it('une ligne décidée par un autre appel ne se décide pas deux fois', async () => {
    const h = harness({ items: 1 });
    h.admitted(5);
    const row = h.awaiting(1);
    h.prisma.kernelItem.rows.find(({ id }: { id: string }) => id === row.id)!.depositTokenHash = 'par-un-autre-appel';
    expect(await h.admit(row)).toBe(false);
    expect(h.left()).toEqual([1, 5]);
  });

  it('avant d’écrire : refuse ce qui ne tiendrait pas, sans compter la ligne remplacée', async () => {
    const h = harness({ items: 2 });
    h.admitted(7, 3);
    h.admitted(5, 1);
    await expect(requireRoom(h.prisma as never, [h.room], 1)).rejects.toBe(FULL);
    await expect(requireRoom(h.prisma as never, [h.room], 1, idOf(5))).resolves.toBeUndefined();
  });

  it.each([['admise, elle garde la place', true], ['retirée, elle la laisse', false]])('avant d’écrire : une ligne en attente ne fait refuser personne avant d’être décidée ; %s', async (_what, kept) => {
    const h = harness({ items: 2 });
    h.admitted(7);
    const other = h.awaiting(5);
    let answered = false;
    const answer = requireRoom(h.prisma as never, [h.room], 1).then(() => 'libre', (error) => { expect(error).toBe(FULL); return 'plein'; }).finally(() => { answered = true; });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(answered).toBe(false);
    if (kept) h.prisma.kernelItem.rows.find(({ id }: { id: string }) => id === other.id)!.depositTokenHash = 'admise';
    else await withdrawItem(h.prisma as never, other as never, async () => undefined);
    expect(await answer).toBe(kept ? 'plein' : 'libre');
  });

  it('devancée par une ligne encore en attente, elle se retire et redemande ; seul ce qui est admis la refuse', async () => {
    const h = harness({ items: 1 });
    const first = h.awaiting(1);
    expect(await h.decide(h.awaiting(9))).toBeNull();
    expect(h.left()).toEqual([1]);
    expect(await h.admit(first)).toBe(true);
    await expect(h.decide(h.awaiting(9))).rejects.toBe(FULL);
    expect(h.left()).toEqual([1]);
  });

  it.each([['depuis longtemps', 20_000], ['à l’instant', 0]])('un élément gardé tient sa place, une seule, même s’il porte encore une attente écrite %s', async (_when, ageMs) => {
    const h = harness({ items: 2 });
    const kept = h.awaiting(1, 1, ageMs);
    h.prisma.kernelItem.rows.find(({ id }) => id === kept.id)!.state = 'COMMITTED';
    const asked = [h.awaiting(5), h.awaiting(9)];
    expect(await Promise.all(asked.map(h.admit))).toEqual([true, false]);
    await expect(requireRoom(h.prisma as never, [h.room], 1)).rejects.toBe(FULL);
    expect(h.left()).toEqual([1, 5]);
  });

  describe('une attente qui dure : la demande qui l’a écrite s’est arrêtée', () => {
    const SECOND = 1_000;

    it('elle ne prend plus de place, ni avant d’écrire ni au moment d’admettre', async () => {
      const h = harness({ items: 1 });
      h.awaiting(1, 1, 20 * SECOND);
      await expect(requireRoom(h.prisma as never, [h.room], 1)).resolves.toBeUndefined();
      const asked = [h.awaiting(5), h.awaiting(9)];
      expect(await Promise.all(asked.map(h.admit))).toEqual([true, false]);
      expect(h.left()).toEqual([1, 5]);
    });

    it('elle ne s’admet plus : elle se retire, et l’appelant redemande', async () => {
      const h = harness({ items: 1 });
      await expect(h.decide(h.awaiting(1, 1, 10 * SECOND))).rejects.toMatchObject({ code: 'UNAVAILABLE', details: { retryAfter: 2 } });
      expect(h.left()).toEqual([]);
      expect(h.removed).toEqual(['k1/0']);
    });

    it('elle compte encore un moment après sa dernière chance d’être admise', async () => {
      const h = harness({ items: 1 });
      const late = h.awaiting(1, 1, 15 * SECOND);
      let answered = false;
      const answer = requireRoom(h.prisma as never, [h.room], 1).then(() => { answered = true; });
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(answered).toBe(false);
      await withdrawItem(h.prisma as never, late as never, async () => undefined);
      await answer;
    });
  });
});
