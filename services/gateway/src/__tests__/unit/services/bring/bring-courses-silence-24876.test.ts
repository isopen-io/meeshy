/**
 * #24876 — trois courses à la milliseconde dans la marque de silence (#22460) : chacune, en ordonnancement FORCÉ,
 * rend les mêmes statuts et la même charge `bring:stopped` chez l'expéditeur qu'un Bring ordinaire.
 *
 * 1. Une annulation entre la sonnerie lue et la marque « a sonné » ne ressuscite pas la marque.
 * 2. Une annulation ordinaire croisée avec le blocage ne laisse aucune marque derrière elle.
 * 3. Deux annulations concurrentes n'annoncent l'arrêt qu'une fois.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut } from '../../../../services/bring/bringService';
import type { BringDeps } from '../../../../services/bring/bringService';
import { AUTRE, MOI } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

type Emission = { readonly room: string; readonly event: string; readonly data: unknown };
type Cache = ReturnType<typeof world>['cache'];

async function ringing() {
  const w = world();
  const emissions: Emission[] = [];
  const io = { to: (room: string) => ({ emit: (event: string, data: unknown) => { emissions.push({ room, event, data }); } }) };
  const deps: BringDeps = { ...w.deps, io: io as never };
  const sent = await sendBring(deps, MOI, AUTRE);
  emissions.length = 0;
  return { deps, cache: w.cache, emissions, bringId: sent.ok ? sent.data.bringId : '' };
}

type Ringing = Awaited<ReturnType<typeof ringing>>;

const toSender = (w: { readonly emissions: readonly Emission[]; readonly bringId: string }) =>
  w.emissions.filter((e) => e.room === `user:${MOI}`).map(({ event, data }) => ({
    event,
    data: { ...(data as Record<string, unknown>), bringId: (data as { bringId?: string }).bringId === w.bringId ? 'ce-bring' : 'autre' },
  }));

const withCache = (w: Ringing, cache: Partial<Cache>): BringDeps => ({ ...w.deps, cache: { ...w.cache, ...cache } });

const liveMarks = (w: Ringing) => [...w.cache.store.entries()]
  .filter(([k, v]) => k === `bring:silence:${w.bringId}` && (JSON.parse(v) as { taken?: boolean }).taken !== true);

const block = (deps: BringDeps) => stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

async function ordinaryTwice() {
  const w = await ringing();
  const statuses = [(await stopBring(w.deps, MOI, w.bringId)).status, (await stopBring(w.deps, MOI, w.bringId)).status];
  return { statuses, toSender: toSender(w) };
}

describe('#24876 — les courses de la marque de silence', () => {
  it('course 1 : une annulation entre « a sonné » lu et la marque réécrite rend 200 puis 404, et une seule charge d’arrêt', async () => {
    const ordinary = await ordinaryTwice();
    const w = await ringing();
    const statuses: number[] = [];
    let cancelled = false;
    const deps = withCache(w, {
      swapUnlessStrict: async (k: string, v: string, keep: readonly string[]) => {
        const previous = await w.cache.swapUnlessStrict(k, v, keep);
        if (k.startsWith('bring:phase:') && !cancelled) {
          cancelled = true;
          statuses.push((await stopBring(w.deps, MOI, w.bringId)).status);
        }
        return previous;
      },
    });

    await block(deps);
    statuses.push((await stopBring(w.deps, MOI, w.bringId)).status);

    expect(cancelled).toBe(true);
    expect(statuses).toEqual(ordinary.statuses);
    expect(toSender(w)).toEqual(ordinary.toSender);
  });

  it('course 2 : l’annulation ordinaire gagne la phase pendant le blocage — aucune marque ne reste, la seconde rend 404', async () => {
    const ordinary = await ordinaryTwice();
    const w = await ringing();
    const statuses: number[] = [];
    let cancelled = false;
    const deps = withCache(w, {
      setnxStrict: async (k: string, v: string) => {
        const taken = await w.cache.setnxStrict(k, v);
        if (k === `bring:silence:${w.bringId}` && !cancelled) {
          cancelled = true;
          statuses.push((await stopBring(w.deps, MOI, w.bringId)).status);
        }
        return taken;
      },
    });

    await block(deps);
    statuses.push((await stopBring(w.deps, MOI, w.bringId)).status);

    expect(cancelled).toBe(true);
    expect(statuses).toEqual(ordinary.statuses);
    expect(toSender(w)).toEqual(ordinary.toSender);
    expect(liveMarks(w)).toEqual([]);
  });

  it('course 2 bis : le blocage gagne la phase pendant l’annulation ordinaire — l’annulation dit l’arrêt à l’expéditeur, la seconde rend 404', async () => {
    const ordinary = await ordinaryTwice();
    const w = await ringing();
    const statuses: number[] = [];
    let blocked = false;
    const deps = withCache(w, {
      del: async (k: string) => {
        if (k === `bring:${w.bringId}` && !blocked) {
          blocked = true;
          await block(w.deps);
        }
        return w.cache.del(k);
      },
      delStrict: async (k: string) => {
        if (k === `bring:${w.bringId}` && !blocked) {
          blocked = true;
          await block(w.deps);
        }
        return w.cache.delStrict(k);
      },
    });

    statuses.push((await stopBring(deps, MOI, w.bringId)).status);
    statuses.push((await stopBring(w.deps, MOI, w.bringId)).status);

    expect(blocked).toBe(true);
    expect(statuses).toEqual(ordinary.statuses);
    expect(toSender(w)).toEqual(ordinary.toSender);
  });

  it('course 3 : deux annulations concurrentes d’un Bring arrêté en silence rendent ce que rendent deux annulations ordinaires concurrentes', async () => {
    const concurrently = async (w: Ringing, key: string) => {
      let waiting: Array<() => void> = [];
      const deps = withCache(w, {
        get: async (k: string) => {
          const value = await w.cache.get(k);
          if (k !== key) return value;
          await new Promise<void>((resolve) => {
            waiting.push(resolve);
            if (waiting.length === 2) { waiting.forEach((r) => r()); waiting = []; }
          });
          return value;
        },
      });
      const outcomes = await Promise.all([stopBring(deps, MOI, w.bringId), stopBring(deps, MOI, w.bringId)]);
      return { statuses: outcomes.map((o) => o.status), toSender: toSender(w) };
    };
    const plain = await ringing();
    const ordinary = await concurrently(plain, `bring:${plain.bringId}`);
    const w = await ringing();
    await block(w.deps);
    w.emissions.length = 0;

    const silenced = await concurrently(w, `bring:silence:${w.bringId}`);

    expect(ordinary.toSender).toHaveLength(1);
    expect(silenced).toEqual(ordinary);
    expect((await stopBring(w.deps, MOI, w.bringId)).status).toBe(404);
  });

  it('course 1 ter : une annulation qui lit « n’a pas sonné » puis voit « a sonné » posé avant sa prise la reprend — 200 avec l’arrêt, puis 404', async () => {
    const ordinary = await ordinaryTwice();
    const w = await ringing();
    const key = `bring:silence:${w.bringId}`;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let readDone!: () => void;
    const read = new Promise<void>((r) => { readDone = r; });
    const reader = withCache(w, { get: async (k: string) => { const v = await w.cache.get(k); if (k === key) { readDone(); await gate; } return v; } });
    let cancel: Promise<{ status: number }> | null = null;
    const deps = withCache(w, {
      advanceStrict: async (k: string, from: string, to: string) => {
        if (k !== key || cancel !== null || from.includes('taken')) return w.cache.advanceStrict(k, from, to);
        cancel = stopBring(reader, MOI, w.bringId);
        await read;
        const moved = await w.cache.advanceStrict(k, from, to);
        release();
        return moved;
      },
    });

    await block(deps);
    const statuses = [(await cancel!).status, (await stopBring(w.deps, MOI, w.bringId)).status];

    expect(statuses).toEqual(ordinary.statuses);
    expect(toSender(w)).toEqual(ordinary.toSender);
  });

  it('course 2 ter : une seconde annulation avant que le blocage perdant n’efface sa marque rend 404', async () => {
    const ordinary = await ordinaryTwice();
    const w = await ringing();
    const statuses: number[] = [];
    let cancelled = false;
    const deps = withCache(w, {
      setnxStrict: async (k: string, v: string) => {
        const taken = await w.cache.setnxStrict(k, v);
        if (k === `bring:silence:${w.bringId}` && !cancelled) {
          cancelled = true;
          statuses.push((await stopBring(w.deps, MOI, w.bringId)).status);
          statuses.push((await stopBring(w.deps, MOI, w.bringId)).status);
        }
        return taken;
      },
    });

    await block(deps);

    expect(statuses).toEqual(ordinary.statuses);
    expect(toSender(w)).toEqual(ordinary.toSender);
  });

  it('deux arrêts en silence croisés gardent la marque du gagnant : l’annulation rend 200 avec l’arrêt, puis 404', async () => {
    const ordinary = await ordinaryTwice();
    const w = await ringing();
    let crossed = false;
    const deps = withCache(w, {
      setnxStrict: async (k: string, v: string) => {
        if (k === `bring:silence:${w.bringId}` && !crossed) {
          crossed = true;
          await stopBringsOnReceptionCut({ ...w.deps, prisma: { ...w.deps.prisma, userPreferences: { findUnique: async () => ({ notification: { bringEnabled: false } }) } } as never }, AUTRE);
        }
        return w.cache.setnxStrict(k, v);
      },
    });

    await block(deps);
    const statuses = [(await stopBring(w.deps, MOI, w.bringId)).status, (await stopBring(w.deps, MOI, w.bringId)).status];

    expect(crossed).toBe(true);
    expect(statuses).toEqual(ordinary.statuses);
    expect(toSender(w)).toEqual(ordinary.toSender);
  });

  it('la marque prise n’a pas de `fromUserId` à sa racine : une passerelle d’avant ce lot la lit absente (404), jamais une seconde annulation', async () => {
    const w = await ringing();
    await block(w.deps);
    await stopBring(w.deps, MOI, w.bringId);

    const taken = JSON.parse(w.cache.store.get(`bring:silence:${w.bringId}`) ?? 'null') as Record<string, unknown>;

    expect(taken).not.toHaveProperty('fromUserId');
    expect(taken).toHaveProperty('taken');
  });
});

const cutOff = (deps: BringDeps): BringDeps => ({
  ...deps,
  prisma: { ...(deps.prisma as object), userPreferences: { findUnique: async () => ({ notification: { bringEnabled: false } }) } } as never,
});
const latch = () => { let open!: () => void; const opened = new Promise<void>((r) => { open = r; }); return { opened, open }; };
const reasons = (w: Ringing) => w.emissions.filter((e) => e.room === `user:${MOI}`).map((e) => `${e.event}:${(e.data as { reason?: string }).reason}`);

describe('#24876 — contre-audit : la première décision reste écrite, la paire n’est jamais ressuscitée', () => {
  it('un arrêt qui PERD la phase ne la réécrit pas : un troisième arrêt en silence garde la marque du blocage gagnant', async () => {
    const w = await ringing();
    const pausedAt = (gate: ReturnType<typeof latch>, reached: ReturnType<typeof latch>) => withCache(w, {
      del: async (k: string) => { if (k === `bring:${w.bringId}`) { reached.open(); await gate.opened; } return w.cache.del(k); },
      delStrict: async (k: string) => { if (k === `bring:${w.bringId}`) { reached.open(); await gate.opened; } return w.cache.delStrict(k); },
    });
    const [gateStop, reachedStop, gateCut, reachedCut] = [latch(), latch(), latch(), latch()];
    const stop = stopBring(pausedAt(gateStop, reachedStop), AUTRE, w.bringId);
    const cut = stopBringsOnReceptionCut(cutOff(pausedAt(gateCut, reachedCut)), AUTRE);
    await reachedStop.opened;
    await reachedCut.opened;

    await block(w.deps);
    gateStop.open();
    await stop;
    gateCut.open();
    await cut;
    const statuses = [(await stopBring(w.deps, MOI, w.bringId)).status, (await stopBring(w.deps, MOI, w.bringId)).status];

    expect({ statuses, sender: reasons(w) }).toEqual({ statuses: [200, 404], sender: ['bring:stopped:sender'] });
  });

  it('un second arrêt en silence après l’annulation ne ressuscite pas la paire : annuler puis renvoyer rend un fantôme neuf (201)', async () => {
    const w = await ringing();
    const gate = latch();
    const reached = latch();
    const late = withCache(w, {
      setnxStrict: async (k: string, v: string) => {
        if (k === `bring:silence:${w.bringId}`) { reached.open(); await gate.opened; }
        return w.cache.setnxStrict(k, v);
      },
    });
    const cut = stopBringsOnReceptionCut(cutOff(late), AUTRE);
    await reached.opened;
    await block(w.deps);
    const cancel = await stopBring(w.deps, MOI, w.bringId);
    gate.open();
    await cut;

    const resend = await sendBring(cutOff(w.deps), MOI, AUTRE);

    expect({ cancel: cancel.status, resend: resend.status, same: resend.ok && resend.data.bringId === w.bringId })
      .toEqual({ cancel: 200, resend: 201, same: false });
  });

  it('l’expéditeur qui bloque pendant que le blocage du destinataire promeut « a sonné » reçoit l’arrêt, comme à l’ordinaire', async () => {
    const plain = await ringing();
    await stopBringsOnBlock(plain.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    const w = await ringing();
    let crossed = false;
    const deps = withCache(w, {
      advanceStrict: async (k: string, from: string, to: string) => {
        if (k === `bring:silence:${w.bringId}` && !crossed && !from.includes('taken')) {
          crossed = true;
          await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
        }
        return w.cache.advanceStrict(k, from, to);
      },
    });

    await block(deps);

    expect(crossed).toBe(true);
    expect(reasons(w)).toEqual(reasons(plain));
    expect(reasons(plain)).toEqual(['bring:stopped:sender']);
  });
});
