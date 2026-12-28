/** Les plafonds des dépôts (#25158, § 6.6) : chacun mène au parcours du code, sauf le quota, qui vaut pour les deux. */
import { KERNEL_DEPOSIT_LIMITS } from '@meeshy/shared/types/kernel-deposit';
import { kernelDepositBudget } from '../../../utils/kernel-deposit-budget';
import { KERNEL_VAULT_QUOTA } from '../KernelVaultService';
import { awaitingHash, isAwaitingRoom } from '../kernel-room';
import { EPOCH, itemBody, kernelWorld, sealOf } from './kernel-deposit-world';

const GIB = 1024 ** 3;
type World = Awaited<ReturnType<typeof kernelWorld>>;

const rows = (w: World, count: number, change: Record<string, unknown> = {}) => {
  for (let n = 0; n < count; n += 1) {
    w.prisma.kernelItem.rows.push({
      id: `${n}`.padStart(24, 'f'), vaultId: w.vaultId, clientItemId: `x${n}`, category: 'VIDEO', cipherSize: 65_536, epoch: EPOCH, state: 'DEPOSITED', depositKeyId: 'k', ...change,
    });
  }
};
const INBOX_FULL = { status: 409, code: 'KERNEL_DEPOSIT_INBOX_FULL' };
const codeStillWorks = async (w: World) => expect((await w.addWithCode('par-le-code')).data.state).toBe('COMMITTED');

describe('les jetons', () => {
  const redisDown = { pipeline: () => { throw new Error('redis muet'); } };

  it.each([['Redis absent', null], ['Redis muet', redisDown]])('%s : 300 par heure, reprises au même sceau comprises', async (_what, redis) => {
    const w = await kernelWorld({ redis });
    for (let n = 0; n < KERNEL_DEPOSIT_LIMITS.tokensPerHour; n += 1) expect((await w.start('un')).status).toBe(200);
    const refused = await w.start('un');
    expect(refused).toMatchObject({ status: 429, code: 'KERNEL_DEPOSIT_BUDGET_EXCEEDED' });
    expect(refused.json.retryAfter).toBe(Number(refused.headers['retry-after']));
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    await codeStillWorks(w);
  });

  it('1 000 par jour, au fil des heures', async () => {
    const now = jest.spyOn(Date, 'now');
    try {
      const { spendToken } = kernelDepositBudget({ redis: null } as never);
      const start = new Date('2026-12-24T00:00:00Z').getTime();
      const waits: number[] = [];
      for (let hour = 0; hour < 4; hour += 1) {
        now.mockReturnValue(start + hour * 3_600_001);
        const left = KERNEL_DEPOSIT_LIMITS.tokensPerDay - hour * KERNEL_DEPOSIT_LIMITS.tokensPerHour;
        for (let n = 0; n < Math.min(left, KERNEL_DEPOSIT_LIMITS.tokensPerHour); n += 1) waits.push(await spendToken('compte-du-jour') ?? 0);
      }
      expect(waits).toEqual(Array(KERNEL_DEPOSIT_LIMITS.tokensPerDay).fill(0));
      expect(await spendToken('compte-du-jour')).toBeGreaterThan(3600);
      expect(await spendToken('un-autre-compte') ?? 0).toBe(0);
    } finally {
      now.mockRestore();
    }
  });

  it('une demande refusée par l’heure ne coûte rien au jour', async () => {
    const now = jest.spyOn(Date, 'now');
    try {
      const { spendToken } = kernelDepositBudget({ redis: null } as never);
      const start = new Date('2026-12-24T00:00:00Z').getTime();
      now.mockReturnValue(start);
      const waits: number[] = [];
      for (let n = 0; n < KERNEL_DEPOSIT_LIMITS.tokensPerDay + 1; n += 1) waits.push(await spendToken('compte-insistant'));
      expect(waits.filter((wait) => wait === 0)).toHaveLength(KERNEL_DEPOSIT_LIMITS.tokensPerHour);
      expect(Math.max(...waits)).toBeLessThanOrEqual(3600);
      now.mockReturnValue(start + 3_600_001);
      expect(await spendToken('compte-insistant')).toBe(0);
    } finally {
      now.mockRestore();
    }
  });

  it('un élément déjà gardé n’en prend pas', async () => {
    const w = await kernelWorld();
    await w.deposit('garde');
    for (let n = 1; n < KERNEL_DEPOSIT_LIMITS.tokensPerHour; n += 1) await w.start('un');
    expect((await w.start('garde')).status).toBe(200);
    expect((await w.start('un')).status).toBe(429);
  });
});

describe('la place', () => {
  /** Des dépôts en cours, le jeton mourant dans `ms`. */
  const pending = (w: World, count: number, ms: number, change: Record<string, unknown> = {}) =>
    rows(w, count, { state: 'PENDING', depositExpiresAt: new Date(w.now().getTime() + ms), ...change });
  const { pendingPerVault, tokenTtlMs } = KERNEL_DEPOSIT_LIMITS;

  it('20 dépôts en cours', async () => {
    const w = await kernelWorld();
    pending(w, pendingPerVault - 1, tokenTtlMs);
    expect((await w.start('un')).status).toBe(200);
    expect(await w.start('deux')).toMatchObject({ status: 429, code: 'KERNEL_DEPOSIT_BUDGET_EXCEEDED' });
    expect((await w.start('un')).status).toBe(200);
    await codeStillWorks(w);
  });

  it('un dépôt en cours expiré ne compte plus dans les 20, mais reste dans la boîte', async () => {
    const w = await kernelWorld();
    pending(w, KERNEL_DEPOSIT_LIMITS.inboxItems - 1, 0);
    expect((await w.start('un')).status).toBe(200);
    expect(await w.start('deux')).toMatchObject(INBOX_FULL);
  });

  it('Retry-After dit quand la première place se libère', async () => {
    const w = await kernelWorld();
    pending(w, 1, 0, { id: 'd'.repeat(24), clientItemId: 'expire' });
    pending(w, pendingPerVault - 1, tokenTtlMs);
    pending(w, 1, 125_400, { id: 'e'.repeat(24), clientItemId: 'premier' });
    const refused = await w.start('un');
    expect(refused).toMatchObject({ status: 429, code: 'KERNEL_DEPOSIT_BUDGET_EXCEEDED', json: { retryAfter: 126 } });
    expect(refused.headers['retry-after']).toBe('126');
    w.advance(126_000);
    expect((await w.start('un')).status).toBe(200);
  });

  it('un dépôt expiré ne reprend que s’il reste une place parmi les 20 ; refusé, il garde ses parts et reprendra', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un', { partCount: 2, cipherSize: 7 * 1024 * 1024 + 500 });
    await w.part(data.id, data.depositToken);
    w.advance(tokenTtlMs);
    pending(w, pendingPerVault, 60_000);
    const before = await w.row(data.id);
    expect(await w.start('un')).toMatchObject({ status: 429, json: { retryAfter: 60 } });
    expect(await w.row(data.id)).toEqual(before);
    w.advance(60_000);
    expect(await w.start('un')).toMatchObject({ status: 200, data: { id: data.id } });
    expect([...w.store.files.keys()]).toEqual([`${before!.storageKey}/0`]);
  });

  it('un dépôt commencé reprend même si le coffre s’est rempli', async () => {
    const w = await kernelWorld();
    await w.start('un');
    rows(w, KERNEL_VAULT_QUOTA.items, { state: 'COMMITTED', depositKeyId: undefined });
    expect((await w.start('un')).status).toBe(200);
    w.advance(tokenTtlMs);
    expect((await w.start('un')).status).toBe(200);
  });

  it('une part ne ranime pas un dépôt expiré entre-temps', async () => {
    const w = await kernelWorld();
    const { data } = await w.start('un');
    const { depositExpiresAt } = (await w.row(data.id))!;
    const { $transaction } = w.prisma;
    w.prisma.$transaction = async (run: never) => {
      w.prisma.$transaction = $transaction;
      w.advance(tokenTtlMs);
      return $transaction(run);
    };
    expect(await w.part(data.id, data.depositToken)).toMatchObject({ status: 403, code: 'KERNEL_DEPOSIT_TOKEN_INVALID' });
    expect(await w.row(data.id)).toMatchObject({ depositExpiresAt });
  });

  it('la boîte : 200 éléments ; un illisible en sort, un converti aussi', async () => {
    const w = await kernelWorld();
    rows(w, KERNEL_DEPOSIT_LIMITS.inboxItems);
    expect(await w.start('un')).toMatchObject(INBOX_FULL);
    await codeStillWorks(w);
    w.prisma.kernelItem.rows[0].depositUnreadableAt = new Date();
    expect((await w.start('un')).status).toBe(200);
    expect(await w.start('deux')).toMatchObject(INBOX_FULL);
    delete w.prisma.kernelItem.rows[1].depositKeyId;
    expect((await w.start('deux')).status).toBe(200);
  });

  it('la boîte : 4 Gio, dépôts en cours compris', async () => {
    const w = await kernelWorld();
    rows(w, 3, { cipherSize: GIB });
    rows(w, 1, { cipherSize: GIB - 65_536, state: 'PENDING', id: 'e'.repeat(24), clientItemId: 'en-cours' });
    expect((await w.start('un')).status).toBe(200);
    expect(await w.start('deux')).toMatchObject(INBOX_FULL);
  });

  it('le quota du coffre vaut pour les deux chemins, illisibles compris', async () => {
    const w = await kernelWorld();
    rows(w, KERNEL_VAULT_QUOTA.bytes / GIB, { cipherSize: GIB, depositUnreadableAt: new Date() });
    const full = { status: 409, code: 'KERNEL_QUOTA_EXCEEDED' };
    expect(await w.start('un')).toMatchObject(full);
    expect(await w.addWithCode('un')).toMatchObject(full);
  });

  it('des dépôts en cours, que personne ne voit, ne ferment pas le parcours du code', async () => {
    const w = await kernelWorld();
    rows(w, KERNEL_VAULT_QUOTA.bytes / GIB - 1, { cipherSize: GIB, state: 'COMMITTED', depositKeyId: undefined });
    rows(w, 1, { cipherSize: GIB, state: 'PENDING', id: 'e'.repeat(24), clientItemId: 'en-cours' });
    expect(await w.start('un')).toMatchObject({ status: 409, code: 'KERNEL_QUOTA_EXCEEDED' });
    await codeStillWorks(w);
  });

  it('coffre plein : le code reprend un dépôt coupé à taille égale, pas en plus gros', async () => {
    const w = await kernelWorld();
    await w.start('un');
    rows(w, KERNEL_VAULT_QUOTA.items - 1, { state: 'COMMITTED', depositKeyId: undefined });
    expect((await w.addWithCode('un')).data.state).toBe('COMMITTED');
    const heavy = await kernelWorld();
    await heavy.start('un');
    rows(heavy, KERNEL_VAULT_QUOTA.bytes / GIB - 1, { cipherSize: GIB, state: 'COMMITTED', depositKeyId: undefined });
    rows(heavy, 1, { cipherSize: GIB - 65_536, state: 'COMMITTED', depositKeyId: undefined, id: 'e'.repeat(24), clientItemId: 'y' });
    expect(await heavy.addWithCode('un', undefined, { cipherSize: 200_000 })).toMatchObject({ code: 'KERNEL_QUOTA_EXCEEDED' });
    expect((await heavy.addWithCode('un')).data.state).toBe('COMMITTED');
  });

  describe('une ligne qui attend encore sa place, quand le même élément est redemandé', () => {
    const waiting = async (w: World, clientItemId: string) => {
      const row = w.prisma.kernelItem.rows.find((candidate) => candidate.clientItemId === clientItemId)!;
      row.depositTokenHash = awaitingHash(row.depositTokenHash ?? row.id);
      return row;
    };

    it('place prise : ni le dépôt ni l’ajout avec code ne passe', async () => {
      const w = await kernelWorld();
      await w.start('sans-code');
      await w.withCode('POST', '/kernel/items', itemBody('avec-code'));
      const rowsWaiting = [await waiting(w, 'sans-code'), await waiting(w, 'avec-code')];
      rows(w, KERNEL_VAULT_QUOTA.items, { state: 'COMMITTED', depositKeyId: undefined });
      const full = { status: 409, code: 'KERNEL_QUOTA_EXCEEDED' };
      expect(await w.start('sans-code')).toMatchObject(full);
      expect(rowsWaiting.map((row) => isAwaitingRoom(row as never))).toEqual([true, true]);
      expect(await w.withCode('POST', '/kernel/items', itemBody('avec-code'))).toMatchObject(full);
    });

    it('place libre : elle est admise, et l’élément va à son terme', async () => {
      const w = await kernelWorld();
      await w.start('un');
      const row = await waiting(w, 'un');
      const { status, data } = await w.start('un');
      expect({ status, id: data.id }).toEqual({ status: 200, id: row.id });
      await w.part(data.id, data.depositToken);
      expect((await w.commit(data.id, data.depositToken)).data.state).toBe('DEPOSITED');
      await w.withCode('POST', '/kernel/items', itemBody('deux'));
      await waiting(w, 'deux');
      expect((await w.addWithCode('deux')).data.state).toBe('COMMITTED');
      expect(w.prisma.kernelItem.rows.some((one) => isAwaitingRoom(one as never))).toBe(false);
    });
  });

  describe('une ligne dont l’attente dure, sa demande s’étant arrêtée', () => {
    const abandoned = () => awaitingHash('sans-suite', Date.now() - 20_000);

    it('elle ne ferme aucune des 20 places, ni la boîte, ni le quota', async () => {
      const w = await kernelWorld();
      rows(w, KERNEL_VAULT_QUOTA.bytes / GIB, { cipherSize: GIB, state: 'PENDING', depositExpiresAt: new Date(w.now().getTime() + tokenTtlMs), depositTokenHash: abandoned() });
      expect((await w.start('un')).status).toBe(200);
      await codeStillWorks(w);
    });

    it('son élément se redemande : avec le même sceau, avec un autre, ou avec le code', async () => {
      const w = await kernelWorld();
      const forget = (clientItemId: string) => { w.prisma.kernelItem.rows.find((row) => row.clientItemId === clientItemId)!.depositTokenHash = abandoned(); };
      await w.start('un');
      forget('un');
      expect((await w.start('un')).status).toBe(200);
      forget('un');
      const { status, data } = await w.start('un', { depositSeal: sealOf('autre') });
      expect(status).toBe(200);
      expect((await w.part(data.id, data.depositToken)).status).toBe(200);
      await w.withCode('POST', '/kernel/items', itemBody('deux'));
      forget('deux');
      expect((await w.addWithCode('deux')).data.state).toBe('COMMITTED');
      expect(await w.items()).toHaveLength(2);
    });
  });

  it('remplacer un dépôt expiré ne compte pas deux fois', async () => {
    const w = await kernelWorld();
    await w.start('un');
    rows(w, KERNEL_DEPOSIT_LIMITS.inboxItems - 1);
    w.advance(KERNEL_DEPOSIT_LIMITS.tokenTtlMs);
    expect((await w.start('un', { depositSeal: sealOf('autre') })).status).toBe(200);
  });
});
