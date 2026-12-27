/**
 * Un effacement du Kernel interrompu reprend tout seul (#26093) : au démarrage
 * puis à intervalle régulier, un nœud à la fois, sans toucher un Kernel recréé.
 */
import { KernelEraseResumeJob, KERNEL_ERASE_GRACE_MS } from '../../../jobs/kernel-erase-resume';
import { fakeKernelPrisma } from '../../../services/kernel/__tests__/kernel-fake-prisma';

const NOW = new Date('2026-12-23T12:00:00Z');
const interrupted = new Date(NOW.getTime() - KERNEL_ERASE_GRACE_MS - 1);

async function harness(options: { claims?: { setnx: () => Promise<boolean>; del: () => Promise<unknown> } } = {}) {
  const prisma = fakeKernelPrisma();
  const removed: string[] = [];
  const told: string[] = [];
  const held = new Set<string>();
  const claims = options.claims ?? {
    async setnx(key: string) { return held.has(key) ? false : Boolean(held.add(key)); },
    async del(key: string) { held.delete(key); },
  };
  const job = (removeFiles?: (keys: readonly string[]) => Promise<void>) => new KernelEraseResumeJob(prisma as never, {
    now: () => NOW, claims: claims as never, removeFiles: removeFiles ?? (async (keys) => { removed.push(...keys); }),
    notices: {
      async recordSecurityEvent(event) { told.push(`${event.eventType} ${event.userId} ${event.metadata?.reason}`); },
      async sendAlert(alert) { told.push(`${alert.email} ${alert.userId} ${alert.consecutiveFailures}${alert.byOwner ? ' à sa demande' : ''}`); },
    },
  });
  const vault = async (userId: string, state: string, destroyedAt: Date | null, epoch = 1) => {
    const row = await prisma.kernelVault.create({ data: { userId, state, destroyedAt, destroyedReason: destroyedAt && 'FAILURES', epoch } });
    await prisma.kernelItem.create({ data: { vaultId: row.id, clientItemId: 'c', storageKey: `kernel/${userId}`, partCount: 1, epoch } });
    await prisma.kernelCategoryKey.create({ data: { vaultId: row.id, category: 'IMAGE', epoch } });
    return row.id as string;
  };
  const stateOf = (id: string) => prisma.kernelVault.rows.find((row) => row.id === id)?.state;
  return { prisma, job, vault, stateOf, removed, held, told };
}

describe('la reprise d’un effacement interrompu', () => {
  it('finit l’effacement et rend le Kernel recréable ; un Kernel actif reste entier', async () => {
    const h = await harness();
    const stuck = await h.vault('a', 'DESTROYING', interrupted);
    const live = await h.vault('b', 'ACTIVE', null);
    await h.job().runNow();
    expect([h.stateOf(stuck), h.stateOf(live)]).toEqual(['DESTROYED', 'ACTIVE']);
    expect(h.removed).toEqual(['kernel/a/0']);
    expect(h.prisma.kernelItem.rows.map((row) => row.vaultId)).toEqual([live]);
    expect(h.prisma.kernelCategoryKey.rows.map((row) => row.vaultId)).toEqual([live]);
    expect(h.held.size).toBe(0);
    expect(h.told).toEqual(['KERNEL_DESTROYED a FAILURES', 'destroyed a 10']);
  });

  it('un effacement demandé par son propriétaire ne se dit pas causé par des échecs', async () => {
    const h = await harness();
    await h.vault('a', 'DESTROYING', interrupted);
    h.prisma.kernelVault.rows[0].destroyedReason = 'USER_REQUEST';
    await h.job().runNow();
    expect(h.told).toEqual(['KERNEL_DESTROYED_BY_OWNER a USER_REQUEST', 'destroyed a 0 à sa demande']);
  });

  it('une raison perdue n’est jamais prêtée au propriétaire', async () => {
    const h = await harness();
    await h.vault('a', 'DESTROYING', interrupted);
    h.prisma.kernelVault.rows[0].destroyedReason = null;
    await h.job().runNow();
    expect(h.told).toEqual(['KERNEL_DESTROYED a UNKNOWN', 'destroyed a 0']);
  });

  it('laisse un effacement qui vient de commencer à la requête qui le mène', async () => {
    const h = await harness();
    const running = await h.vault('a', 'DESTROYING', NOW);
    await h.job().runNow();
    expect(h.stateOf(running)).toBe('DESTROYING');
  });

  it('deux nœuds : un seul reprend', async () => {
    const h = await harness();
    await h.vault('a', 'DESTROYING', interrupted);
    let release: () => void = () => undefined;
    let arrive: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reached = new Promise<void>((resolve) => { arrive = resolve; });
    const first = h.job(async () => { arrive(); await gate; }).runNow();
    await reached;
    await h.job().runNow();
    expect(h.removed).toEqual([]);
    release();
    await first;
    expect(h.told).toEqual(['KERNEL_DESTROYED a FAILURES', 'destroyed a 10']);
  });

  it('un magasin de verrous en panne ne retient pas la reprise', async () => {
    const broken = async () => { throw new Error('redis muet'); };
    const h = await harness({ claims: { setnx: broken, del: broken } });
    const stuck = await h.vault('a', 'DESTROYING', interrupted);
    await h.job().runNow();
    expect(h.stateOf(stuck)).toBe('DESTROYED');
  });

  it('un Kernel qui échoue ne retient pas les autres, et se reprend au passage suivant', async () => {
    const h = await harness();
    const first = await h.vault('a', 'DESTROYING', interrupted);
    const second = await h.vault('b', 'DESTROYING', interrupted);
    const read = h.prisma.kernelItem.findMany;
    h.prisma.kernelItem.findMany = async (args: any) => {
      if (args.where.vaultId === first) throw new Error('mongo muet');
      return read(args);
    };
    await h.job().runNow();
    expect([h.stateOf(first), h.stateOf(second)]).toEqual(['DESTROYING', 'DESTROYED']);
    h.prisma.kernelItem.findMany = read;
    await h.job().runNow();
    expect(h.stateOf(first)).toBe('DESTROYED');
  });

  describe('l’annonce d’un effacement clos que personne n’a dite (#26096)', () => {
    const HOUR = 3600_000;
    const at = (ms: number) => new Date(NOW.getTime() + ms);
    async function due(answers: { mail?: Array<boolean | void>; journal?: Array<boolean | void> } = {}, erasedAt = at(-HOUR)) {
      const h = await harness();
      const told: string[] = [];
      const say = (what: string, queue: Array<boolean | void> = []) => async () => { told.push(what); return queue.length ? queue.shift() : true; };
      const recordSecurityEvent = say('journal', answers.journal);
      const sendAlert = say('courriel', answers.mail);
      await h.prisma.kernelErasureNotice.create({ data: { vaultId: 'v', userId: 'a', epoch: 1, reason: 'FAILURES', erasedAt, dueAt: at(-1), tries: 0 } });
      const pass = (now = NOW) => new KernelEraseResumeJob(h.prisma as never, { now: () => now, claims: { async setnx() { return true; }, async del() {} } as never, notices: { recordSecurityEvent, sendAlert } }).runNow();
      return { pass, told, rows: h.prisma.kernelErasureNotice.rows };
    }

    it('part une fois, puis plus rien n’est dû', async () => {
      const h = await due();
      await h.pass();
      await h.pass(at(2 * HOUR));
      expect(h.told).toEqual(['journal', 'courriel']);
      expect(h.rows).toEqual([]);
    });

    it('un courriel manqué repart seul, sans second journal', async () => {
      const h = await due({ mail: [false] });
      await h.pass();
      await h.pass(at(HOUR / 2));
      expect(h.told).toEqual(['journal', 'courriel']);
      await h.pass(at(HOUR + 1));
      expect(h.told).toEqual(['journal', 'courriel', 'courriel']);
      expect(h.rows).toEqual([]);
    });

    it('un journal manqué repart seul, sans second courriel', async () => {
      const h = await due({ journal: [false] });
      await h.pass();
      await h.pass(at(HOUR + 1));
      expect(h.told).toEqual(['journal', 'courriel', 'journal']);
    });

    it('réservée puis coupée par un arrêt du serveur, une annonce tardive part quand même', async () => {
      const h = await due({}, at(-8 * 24 * HOUR));
      Object.assign(h.rows[0]!, { tries: 1 });
      await h.pass();
      expect(h.told).toEqual(['journal', 'courriel']);
      expect(h.rows).toEqual([]);
    });

    it('deux nœuds ensemble ne la disent qu’une fois', async () => {
      const h = await due();
      await Promise.all([h.pass(), h.pass()]);
      expect(h.told).toEqual(['journal', 'courriel']);
    });

    it('toujours manqué, il s’espace puis s’arrête à cinq courriels', async () => {
      const h = await due({ mail: Array.from({ length: 200 }, () => false) });
      const sent: number[] = [];
      for (let hour = 0; hour < 8 * 24; hour += 1) {
        const before = h.told.length;
        await h.pass(at(hour * HOUR + 1));
        if (h.told.length > before) sent.push(hour);
      }
      // Une panne de six jours se rattrape encore.
      expect(sent).toEqual([0, 1, 6, 31, 156]);
      expect(h.rows).toEqual([]);
    });

    it('un effacement de onze minutes ne s’annonce qu’une fois : la requête l’a réservé', async () => {
      const h = await harness();
      const id = await h.vault('a', 'DESTROYING', interrupted);
      let clock = NOW.getTime();
      const said: string[] = [];
      const job = (sendAlert: () => Promise<void>) => new KernelEraseResumeJob(h.prisma as never, {
        now: () => new Date(clock), claims: { async setnx() { return true; }, async del() {} } as never,
        removeFiles: async () => { clock += 11 * 60_000; },
        notices: { async recordSecurityEvent() {}, sendAlert },
      });
      const other = job(async () => { said.push('reprise'); });
      await job(async () => { said.push('requête'); await other.runNow(); }).runNow();
      expect(h.stateOf(id)).toBe('DESTROYED');
      expect(said).toEqual(['requête']);
    });

    it('au bout de sept jours, elle s’arrête, après un essai au moins', async () => {
      const h = await due({ mail: [false, false] }, at(-8 * 24 * HOUR));
      await h.pass();
      expect(h.told).toEqual(['journal', 'courriel']);
      await h.pass(at(HOUR));
      expect(h.told).toEqual(['journal', 'courriel']);
      expect(h.rows).toEqual([]);
    });
  });

  it('part au démarrage et s’arrête avec la passerelle', async () => {
    jest.useFakeTimers();
    try {
      const h = await harness();
      const job = h.job();
      const run = jest.spyOn(job, 'runNow').mockResolvedValue(undefined);
      job.start();
      expect(run).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(10 * 60_000);
      const beats = run.mock.calls.length;
      expect(beats).toBeGreaterThan(1);
      job.stop();
      jest.advanceTimersByTime(60 * 60_000);
      expect(run).toHaveBeenCalledTimes(beats);
    } finally {
      jest.useRealTimers();
    }
  });
});
