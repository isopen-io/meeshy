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
      swapStrict: async (k: string, v: string) => {
        const previous = await w.cache.swapStrict(k, v);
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
