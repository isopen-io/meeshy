/** Un ancien client ouvre un coffre qui a des dépôts (#25158, § 6.5) : on le lui dit, une fois par jour. */
import { announceWaitingDeposits, WAITING_DEPOSITS_TEXT } from '../kernel-deposit-notice';

let seq = 0;

function setup({ redis = null, waiting = true, systemLanguage = 'pt-BR' }: { redis?: unknown; waiting?: boolean; systemLanguage?: string | null } = {}) {
  const userId = `compte-${(seq += 1)}`;
  const create = jest.fn(async (_params: Record<string, unknown>) => ({ id: 'n' }) as unknown);
  const seen = jest.fn(async (_query: unknown) => (waiting ? { id: 'i' } : null));
  const fastify = {
    redis,
    notificationService: { createSystemNotification: create },
    prisma: { kernelItem: { findFirst: seen }, user: { findUnique: async () => ({ systemLanguage }) } },
  };
  return { create, seen, open: () => announceWaitingDeposits(fastify as never, { userId, vaultId: 'v', epoch: 4 }), userId };
}

const fakeRedis = () => {
  const keys = new Map<string, unknown[]>();
  return {
    keys,
    async set(key: string, ...rest: unknown[]) { if (keys.has(key)) return null; keys.set(key, rest); return 'OK'; },
    async del(key: string) { return Number(keys.delete(key)); },
  };
};

describe('l’avis aux anciens clients', () => {
  it('part une fois, dans la langue du destinataire', async () => {
    const redis = fakeRedis();
    const h = setup({ redis });
    await h.open();
    await h.open();
    expect(h.create.mock.calls).toEqual([[{ recipientUserId: h.userId, content: WAITING_DEPOSITS_TEXT.pt, systemType: 'feature', lang: 'pt' }]]);
    expect(h.seen).toHaveBeenCalledWith(expect.objectContaining({ where: { vaultId: 'v', epoch: 4, state: 'DEPOSITED' } }));
    expect([...redis.keys.values()]).toEqual([['1', 'EX', 86_400, 'NX']]);
  });

  it('Redis absent ou muet : la mémoire du processus compte', async () => {
    for (const redis of [null, { set: async () => { throw new Error('muet'); }, del: async () => { throw new Error('muet'); } }]) {
      const h = setup({ redis });
      await h.open();
      await h.open();
      expect(h.create).toHaveBeenCalledTimes(1);
    }
  });

  it('un envoi manqué se retente à l’ouverture suivante', async () => {
    const h = setup({ redis: fakeRedis() });
    h.create.mockRejectedValueOnce(new Error('panne')).mockResolvedValueOnce(null);
    await h.open();
    await h.open();
    await h.open();
    await h.open();
    expect(h.create).toHaveBeenCalledTimes(3);
  });

  it('rien à montrer : rien ne part ; aucune langue connue : le français', async () => {
    const empty = setup({ waiting: false });
    await empty.open();
    expect(empty.create).not.toHaveBeenCalled();
    const h = setup({ systemLanguage: null });
    await h.open();
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ content: WAITING_DEPOSITS_TEXT.fr }));
  });

  it('dit la même chose dans les sept langues de l’interface', () => {
    expect(Object.keys(WAITING_DEPOSITS_TEXT).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt']);
  });
});
