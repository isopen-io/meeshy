/**
 * #14468 — un double appui pendant un décompte refusé ne répond jamais « ça sonne ».
 *
 * La paire porte l'état dès le `SETNX`, avant le décompte et le rejugement : un second
 * appui qui la lit rendait `200` alors que le premier finissait en `429`, `503` ou refus.
 * Le second appui qui lit `pending` (`attente`) doit attendre un temps borné, puis rendre
 * le même Bring s'il sonne, sinon le refus du premier ou `503`.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

const memCache = () => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    getStrict: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setStrict: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    setnxStrict: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    swapStrict: async (k: string, v: string) => { const old = m.get(k) ?? null; m.set(k, v); return old; },
    swapUnlessStrict: async (k: string, v: string, keep: readonly string[]) => { const old = m.get(k) ?? null; if (old !== null && keep.includes(old)) return old; m.set(k, v); return old; },
    advanceStrict: async (k: string, from: string, to: string) => { if (m.get(k) !== from) return false; m.set(k, to); return true; },
    del: async (k: string) => { m.delete(k); },
    delStrict: async (k: string) => { m.delete(k); },
  };
};

function depsWith(over: Partial<BringDeps> & { readonly blocked: { at: Date | null } }) {
  const emits: string[] = [];
  const pushes: string[] = [];
  const released: string[] = [];
  const cache = memCache();
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: over.blocked.at }) },
      userPreferences: { findUnique: async () => null },
    } as never,
    cache,
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: {
      consume: async () => ({ remaining: 2, exceeded: false }),
      release: async (_perDay, key) => { released.push(key); },
    },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}:${ev}`); } }) } as never,
    push: { sendToUser: async (p: { readonly type?: string; readonly data?: Record<string, unknown> }) => { pushes.push(String(p.data?.kind ?? p.type ?? 'push')); return []; } } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
    ...over,
  };
  return { deps, emits, pushes, released, cache };
}

type QuotaResult = { readonly remaining: number; readonly exceeded: boolean } | null;
type GateState = { entered: boolean; cost1: number; released: string[] };

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function waitUntil(predicate: () => boolean, label: string): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > 2000) throw new Error(`timeout waiting ${label}`);
    await sleep(5);
  }
}

function makeGate(): { readonly gate: Promise<void>; readonly release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  return { gate, release };
}

/** Premier décompte de coût 1 bloqué sur la porte ; les suivants rendent `rest` aussitôt. */
function gatedQuota(gate: Promise<void>, first: QuotaResult, rest: QuotaResult, state: GateState) {
  return {
    consume: async (_perDay: number, _key: string, cost: number): Promise<QuotaResult> => {
      if (cost === 0) return { remaining: 2, exceeded: false };
      state.cost1 += 1;
      if (state.cost1 === 1) {
        state.entered = true;
        await gate;
        return first;
      }
      return rest;
    },
    release: async (_perDay: number, key: string): Promise<void> => { state.released.push(key); },
  };
}

const OK: QuotaResult = { remaining: 2, exceeded: false };
const ringEmits = (emits: readonly string[]): string[] => emits.filter((e) => e.endsWith(':bring:ring'));
const phaseKeys = (cache: ReturnType<typeof memCache>): string[] => [...cache.store.keys()].filter((k) => k.startsWith('bring:phase:'));

describe('#14468 — le second appui pendant le décompte', () => {
  it('premier libéré vers la sonnerie pendant l’attente du second ⇒ second 200, même bringId, un seul son, un seul décompte', async () => {
    const state: GateState = { entered: false, cost1: 0, released: [] };
    const { gate, release } = makeGate();
    const { deps, emits, cache } = depsWith({ blocked: { at: null }, quota: gatedQuota(gate, OK, OK, state) });

    const first = sendBring(deps, MOI, AUTRE, 'need_help');
    await waitUntil(() => state.entered, 'premier décompte');
    // La phase « en attente » est posée avant le SETNX de la paire, avant tout décompte.
    expect(phaseKeys(cache).map((k) => cache.store.get(k))).toEqual(['attente']);
    expect(cache.store.has(`bring:pair:${MOI}:${AUTRE}`)).toBe(true);

    let secondSettled = false;
    const second = sendBring(deps, MOI, AUTRE, 'call_me').then((out) => { secondSettled = true; return out; });
    await sleep(50);
    expect(secondSettled).toBe(false);

    release();
    const [firstOut, secondOut] = await Promise.all([first, second]);

    expect(firstOut).toMatchObject({ ok: true, status: 201 });
    expect(secondOut).toMatchObject({ ok: true, status: 200 });
    if (firstOut.ok && secondOut.ok) {
      expect(secondOut.data.bringId).toBe(firstOut.data.bringId);
      expect(secondOut.data.message).toBe('need_help');
    }
    expect(ringEmits(emits)).toHaveLength(1);
    expect(state.cost1).toBe(1);
    expect(state.released).toEqual([]);
  });

  it('la phase « en attente » est posée avant la réclamation de la paire', async () => {
    const { deps, cache } = depsWith({ blocked: { at: null } });
    const order: string[] = [];
    const hooked = {
      ...cache,
      setStrict: async (k: string, v: string) => { if (k.startsWith('bring:phase:')) order.push('phase'); await cache.setStrict(k, v); },
      setnxStrict: async (k: string, v: string) => { if (k.startsWith('bring:pair:')) order.push('pair'); return cache.setnxStrict(k, v); },
    };
    await sendBring({ ...deps, cache: hooked }, MOI, AUTRE);

    expect(order).toEqual(['phase', 'pair']);
  });

  it('premier libéré vers exceeded ⇒ second 429, aucun son, décompte rendu', async () => {
    const state: GateState = { entered: false, cost1: 0, released: [] };
    const { gate, release } = makeGate();
    const exceeded: QuotaResult = { remaining: 0, exceeded: true };
    const { deps, emits } = depsWith({ blocked: { at: null }, quota: gatedQuota(gate, exceeded, exceeded, state) });

    const first = sendBring(deps, MOI, AUTRE);
    await waitUntil(() => state.entered, 'premier décompte');
    const second = sendBring(deps, MOI, AUTRE);
    await sleep(20);
    release();
    const [firstOut, secondOut] = await Promise.all([first, second]);

    expect(firstOut).toMatchObject({ ok: false, status: 429, code: 'BRING_QUOTA_EXCEEDED' });
    expect(secondOut).toMatchObject({ ok: false, status: 429, code: 'BRING_QUOTA_EXCEEDED' });
    expect(ringEmits(emits)).toEqual([]);
    expect(state.released.length).toBeGreaterThanOrEqual(1);
  });

  it('premier libéré vers compteur injoignable ⇒ second 503, aucun son', async () => {
    const state: GateState = { entered: false, cost1: 0, released: [] };
    const { gate, release } = makeGate();
    const { deps, emits } = depsWith({ blocked: { at: null }, quota: gatedQuota(gate, null, null, state) });

    const first = sendBring(deps, MOI, AUTRE);
    await waitUntil(() => state.entered, 'premier décompte');
    const second = sendBring(deps, MOI, AUTRE);
    await sleep(20);
    release();
    const [firstOut, secondOut] = await Promise.all([first, second]);

    expect(firstOut).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(secondOut).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(ringEmits(emits)).toEqual([]);
    expect(state.released).toEqual([]);
  });

  it('blocage posé pendant la porte ⇒ premier et second 403, aucun son', async () => {
    const blocked = { at: null as Date | null };
    const state: GateState = { entered: false, cost1: 0, released: [] };
    const { gate, release } = makeGate();
    const { deps, emits } = depsWith({ blocked, quota: gatedQuota(gate, OK, OK, state) });

    const first = sendBring(deps, MOI, AUTRE);
    await waitUntil(() => state.entered, 'premier décompte');
    const second = sendBring(deps, MOI, AUTRE);
    await sleep(20);
    blocked.at = new Date(NOW);
    release();
    const [firstOut, secondOut] = await Promise.all([first, second]);

    expect(firstOut).toMatchObject({ ok: false, status: 403 });
    expect(secondOut).toMatchObject({ ok: false, status: 403 });
    expect(ringEmits(emits)).toEqual([]);
    expect(state.released.length).toBeGreaterThanOrEqual(1);
  });

  it('porte jamais libérée pendant le second ⇒ second 503 après un temps borné, puis premier 201 (jamais de faux 200)', async () => {
    const state: GateState = { entered: false, cost1: 0, released: [] };
    const { gate, release } = makeGate();
    const { deps, emits } = depsWith({ blocked: { at: null }, quota: gatedQuota(gate, OK, OK, state) });

    let firstSettled = false;
    const first = sendBring(deps, MOI, AUTRE).then((out) => { firstSettled = true; return out; });
    await waitUntil(() => state.entered, 'premier décompte');

    const startedAt = Date.now();
    const secondOut = await sendBring(deps, MOI, AUTRE);
    const waitedMs = Date.now() - startedAt;

    expect(secondOut).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(waitedMs).toBeGreaterThanOrEqual(200);
    expect(waitedMs).toBeLessThan(2000);
    expect(firstSettled).toBe(false);

    release();
    expect(await first).toMatchObject({ ok: true, status: 201 });
    expect(ringEmits(emits)).toHaveLength(1);
  });

  it('premier déjà sonné ⇒ second 200 immédiat, même bringId et même message', async () => {
    const { deps, emits, released } = depsWith({ blocked: { at: null } });
    const firstOut = await sendBring(deps, MOI, AUTRE, 'need_help');
    expect(firstOut).toMatchObject({ ok: true, status: 201 });

    const secondOut = await sendBring(deps, MOI, AUTRE, 'call_me');

    expect(secondOut).toMatchObject({ ok: true, status: 200 });
    if (firstOut.ok && secondOut.ok) {
      expect(secondOut.data.bringId).toBe(firstOut.data.bringId);
      expect(secondOut.data.message).toBe('need_help');
    }
    expect(ringEmits(emits)).toHaveLength(1);
    expect(released).toEqual([]);
  });

  it('lecture de la phase en erreur ⇒ second 503, jamais 200', async () => {
    const state: GateState = { entered: false, cost1: 0, released: [] };
    const { gate, release } = makeGate();
    const { deps, emits, cache } = depsWith({ blocked: { at: null }, quota: gatedQuota(gate, OK, OK, state) });

    const first = sendBring(deps, MOI, AUTRE);
    await waitUntil(() => state.entered, 'premier décompte');
    const failing = {
      ...cache,
      getStrict: async (k: string) => {
        if (k.startsWith('bring:phase:')) throw new Error('redis');
        return cache.getStrict(k);
      },
    };
    const secondOut = await sendBring({ ...deps, cache: failing }, MOI, AUTRE);

    expect(secondOut).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });

    release();
    expect(await first).toMatchObject({ ok: true, status: 201 });
    expect(ringEmits(emits)).toHaveLength(1);
  });

  it('phase décidée pendant l’attente ⇒ second 503, puis premier 404 annulé, aucun son', async () => {
    const state: GateState = { entered: false, cost1: 0, released: [] };
    const { gate, release } = makeGate();
    const { deps, emits, cache } = depsWith({ blocked: { at: null }, quota: gatedQuota(gate, OK, OK, state) });

    const first = sendBring(deps, MOI, AUTRE);
    await waitUntil(() => state.entered, 'premier décompte');
    const second = sendBring(deps, MOI, AUTRE);
    await sleep(20);
    for (const key of phaseKeys(cache)) cache.store.set(key, 'stoppe');
    const secondOut = await second;

    expect(secondOut).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });

    release();
    expect(await first).toMatchObject({ ok: false, status: 404, code: 'BRING_CANCELLED' });
    expect(ringEmits(emits)).toEqual([]);
  });

  it('phase absente pour un Bring à phase (évincée) ⇒ second 503, pas le 200 de l’héritage', async () => {
    const state: GateState = { entered: false, cost1: 0, released: [] };
    const { gate, release } = makeGate();
    const { deps, emits, cache } = depsWith({ blocked: { at: null }, quota: gatedQuota(gate, OK, OK, state) });

    const first = sendBring(deps, MOI, AUTRE);
    await waitUntil(() => state.entered, 'premier décompte');
    for (const key of phaseKeys(cache)) cache.store.delete(key);
    const secondOut = await sendBring(deps, MOI, AUTRE);

    expect(secondOut).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });

    release();
    expect(await first).toMatchObject({ ok: false, status: 404, code: 'BRING_NOT_FOUND' });
    expect(ringEmits(emits)).toEqual([]);
  });

  it('paire sans phased ni phase (héritage) ⇒ second 200 immédiat, comme avant', async () => {
    const { deps, emits, cache } = depsWith({ blocked: { at: null } });
    const firstOut = await sendBring(deps, MOI, AUTRE);
    expect(firstOut).toMatchObject({ ok: true, status: 201 });
    const legacy = (raw: string): string => {
      const { marked: _marked, phased: _phased, ...rest } = JSON.parse(raw) as Record<string, unknown>;
      return JSON.stringify(rest);
    };
    [...cache.store.keys()].filter((k) => k.startsWith('bring:rang:') || k.startsWith('bring:phase:')).forEach((k) => cache.store.delete(k));
    [...cache.store.entries()].filter(([k]) => k.startsWith('bring:')).forEach(([k, v]) => cache.store.set(k, legacy(v)));

    const secondOut = await sendBring(deps, MOI, AUTRE);

    expect(secondOut).toMatchObject({ ok: true, status: 200 });
    if (firstOut.ok && secondOut.ok) expect(secondOut.data.bringId).toBe(firstOut.data.bringId);
    expect(ringEmits(emits)).toHaveLength(1);
  });
});
