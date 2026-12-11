/**
 * #14469 (contre-audit du Bring, N4) — un arrêt n'est annoncé que pour un Bring qui a
 * SONNÉ. Un Bring encore en cours d'envoi qu'un blocage, une coupure de réception ou
 * une annulation arrête s'efface en silence : ni `bring:stopped`, ni push d'arrêt — sans
 * quoi le bloqué apprendrait qu'un Bring venait d'être tenté. La décision « a sonné / a
 * été arrêté avant » se prend d'un seul `SETNX` sur la marque de phase, que l'envoi et
 * l'arrêt se disputent : un seul des deux gagne, quel que soit l'entrelacement.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  sendBring,
  stopBring,
  stopBringsOnBlock,
  stopBringsOnReceptionCut,
  type BringDeps,
} from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

type Hook = (key: string) => Promise<void>;

const memCache = (beforeSetnx: { current: Hook }) => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    getStrict: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => {
      await beforeSetnx.current(k);
      if (m.has(k)) return false;
      m.set(k, v);
      return true;
    },
    setnxStrict: async (k: string, v: string) => {
      await beforeSetnx.current(k);
      if (m.has(k)) return false;
      m.set(k, v);
      return true;
    },
    del: async (k: string) => { m.delete(k); },
  };
};

type World = {
  readonly bringBlockedAt: { at: Date | null };
  readonly receives: { value: boolean };
};

function harness() {
  const world: World = { bringBlockedAt: { at: null }, receives: { value: true } };
  const emits: string[] = [];
  const pushes: string[] = [];
  const released: string[] = [];
  const beforeSetnx = { current: (async () => undefined) as Hook };
  const cache = memCache(beforeSetnx);
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: world.bringBlockedAt.at }) },
      userPreferences: { findUnique: async () => ({ notification: { bringEnabled: world.receives.value } }) },
    } as never,
    cache,
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: {
      consume: async () => ({ remaining: 2, exceeded: false }),
      release: async (_perDay, key) => { released.push(key); },
    },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}:${ev}`); } }) } as never,
    push: { sendToUser: async (p: { userId: string; data?: Record<string, unknown> }) => { pushes.push(`${p.userId}:${String(p.data?.type ?? '')}`); return []; } } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  return { deps, world, emits, pushes, released, beforeSetnx };
}

const stops = (emits: readonly string[]) => emits.filter((e) => e.endsWith('bring:stopped'));
const rings = (emits: readonly string[]) => emits.filter((e) => e.endsWith('bring:ring'));
const isPhase = (key: string) => key.startsWith('bring:phase:');

/** L'arrêt s'exécute ENTRE le rejugement de l'envoi et sa sonnerie : la fenêtre que N4 décrit. */
function stopJustBeforeRinging(h: ReturnType<typeof harness>, stop: () => Promise<unknown>): void {
  let fired = false;
  h.beforeSetnx.current = async (key) => {
    if (!isPhase(key) || fired) return;
    fired = true;
    await stop();
  };
}

describe('#14469 — un arrêt n’est annoncé que pour un Bring qui a sonné', () => {
  it('le destinataire bloque le Bring pendant l’envoi : rien ne sonne, rien ne s’annonce, le décompte est rendu', async () => {
    const h = harness();
    stopJustBeforeRinging(h, async () => {
      h.world.bringBlockedAt.at = new Date(NOW);
      await stopBringsOnBlock(h.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    });

    const out = await sendBring(h.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(rings(h.emits)).toEqual([]);
    expect(stops(h.emits)).toEqual([]);
    expect(h.pushes).toEqual([]);
    expect(h.released).toHaveLength(1);
  });

  it('l’expéditeur bloque le destinataire pendant l’envoi : le bloqué n’apprend pas qu’un Bring venait d’être tenté', async () => {
    const h = harness();
    stopJustBeforeRinging(h, async () => {
      h.world.bringBlockedAt.at = new Date(NOW);
      await stopBringsOnBlock(h.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    });

    await sendBring(h.deps, MOI, AUTRE);

    expect(h.emits.filter((e) => e.startsWith(`user:${AUTRE}`))).toEqual([]);
    expect(h.pushes.filter((p) => p.startsWith(`${AUTRE}:`))).toEqual([]);
  });

  it('la réception coupée pendant l’envoi : aucun arrêt annoncé sur les appareils du destinataire', async () => {
    const h = harness();
    stopJustBeforeRinging(h, async () => {
      h.world.receives.value = false;
      await stopBringsOnReceptionCut(h.deps, AUTRE);
    });

    const out = await sendBring(h.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(rings(h.emits)).toEqual([]);
    expect(stops(h.emits)).toEqual([]);
    expect(h.pushes).toEqual([]);
  });

  it('l’expéditeur annule avant la sonnerie : l’annulation réussit, le destinataire ne reçoit rien', async () => {
    const h = harness();
    let cancelled: unknown;
    stopJustBeforeRinging(h, async () => {
      const bringId = [...(h.deps.cache as unknown as { store: Map<string, string> }).store.keys()]
        .find((k) => /^bring:[0-9a-f]{24}$/.test(k))?.slice('bring:'.length) ?? '';
      cancelled = await stopBring(h.deps, MOI, bringId);
    });

    const out = await sendBring(h.deps, MOI, AUTRE);

    expect(cancelled).toMatchObject({ ok: true, data: { stopped: true } });
    expect(out).toMatchObject({ ok: false, code: 'BRING_NOT_FOUND' });
    expect(h.emits).toEqual([]);
    expect(h.pushes).toEqual([]);
  });

  it('un blocage APRÈS la sonnerie arrête toujours le Bring chez le destinataire, socket et push', async () => {
    const h = harness();
    const out = await sendBring(h.deps, MOI, AUTRE);
    expect(out).toMatchObject({ ok: true, status: 201 });

    h.world.bringBlockedAt.at = new Date(NOW);
    await stopBringsOnBlock(h.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(stops(h.emits)).toEqual([`user:${AUTRE}:bring:stopped`]);
    expect(h.pushes.filter((p) => p.startsWith(`${AUTRE}:`)).length).toBeGreaterThanOrEqual(2);
  });

  it('un arrêt silencieux libère la paire : un nouveau Bring peut partir et sonner', async () => {
    const h = harness();
    stopJustBeforeRinging(h, async () => {
      h.world.receives.value = false;
      await stopBringsOnReceptionCut(h.deps, AUTRE);
    });
    await sendBring(h.deps, MOI, AUTRE);

    h.world.receives.value = true;
    h.beforeSetnx.current = async () => undefined;
    const again = await sendBring(h.deps, MOI, AUTRE);

    expect(again).toMatchObject({ ok: true, status: 201 });
    expect(rings(h.emits)).toEqual([`user:${AUTRE}:bring:ring`]);
  });

  it('deux arrêts concurrents avant la sonnerie : le second relit la pierre tombale et n’annonce rien non plus', async () => {
    const h = harness();
    stopJustBeforeRinging(h, async () => {
      h.world.bringBlockedAt.at = new Date(NOW);
      await Promise.all([
        stopBringsOnBlock(h.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' }),
        stopBringsOnBlock(h.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' }),
      ]);
    });

    await sendBring(h.deps, MOI, AUTRE);

    expect(h.emits).toEqual([]);
    expect(h.pushes).toEqual([]);
    expect(h.released).toHaveLength(1);
  });

  it('un raté de Redis pendant l’arrêt d’un Bring qui SONNE : setnx replié en mémoire ne fait pas taire l’arrêt', async () => {
    const h = harness();
    await sendBring(h.deps, MOI, AUTRE);
    const bringId = h.emits.length ? [...(h.deps.cache as unknown as { store: Map<string, string> }).store.keys()]
      .find((k) => /^bring:[0-9a-f]{24}$/.test(k))?.slice('bring:'.length) ?? '' : '';
    const lying = { ...h.deps.cache, setnx: async () => true };

    await stopBring({ ...h.deps, cache: lying }, AUTRE, bringId);

    expect(stops(h.emits)).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
  });

  it('une phase illisible à l’arrêt d’un Bring qui sonne : l’arrêt est annoncé', async () => {
    const h = harness();
    await sendBring(h.deps, MOI, AUTRE);
    h.world.bringBlockedAt.at = new Date(NOW);
    const blind = { ...h.deps.cache, setnxStrict: async () => { throw new Error('redis'); }, getStrict: async () => { throw new Error('redis'); } };

    await stopBringsOnBlock({ ...h.deps, cache: blind }, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(stops(h.emits)).toEqual([`user:${AUTRE}:bring:stopped`]);
  });

  it('une phase illisible à l’envoi : rien ne sonne, le décompte est rendu, le Bring est indisponible (503)', async () => {
    const h = harness();
    const blind = { ...h.deps.cache, setnxStrict: async () => { throw new Error('redis'); } };

    const out = await sendBring({ ...h.deps, cache: blind }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(rings(h.emits)).toEqual([]);
    expect(h.pushes).toEqual([]);
    expect(h.released).toHaveLength(1);
  });

  it('un Bring posé par une passerelle d’avant l’arbitre (déploiement progressif) qui sonne : un blocage l’arrête et l’annonce', async () => {
    const h = harness();
    await sendBring(h.deps, MOI, AUTRE);
    const store = (h.deps.cache as unknown as { store: Map<string, string> }).store;
    const legacy = (raw: string): string => {
      const { arbitrated: _arbitrated, ...rest } = JSON.parse(raw) as Record<string, unknown>;
      return JSON.stringify(rest);
    };
    [...store.keys()].filter(isPhase).forEach((k) => store.delete(k));
    [...store.entries()].filter(([k]) => k.startsWith('bring:')).forEach(([k, v]) => store.set(k, legacy(v)));
    h.world.bringBlockedAt.at = new Date(NOW);

    await stopBringsOnBlock(h.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(stops(h.emits)).toEqual([`user:${AUTRE}:bring:stopped`]);
    expect(h.pushes.filter((p) => p.startsWith(`${AUTRE}:`))).not.toEqual([]);
  });

  it('deux passerelles, l’envoi replié en mémoire sur l’une : un blocage traité sur l’autre arrête et annonce', async () => {
    const h = harness();
    const redis = (h.deps.cache as unknown as { store: Map<string, string> }).store;
    const nodeA = {
      ...h.deps.cache,
      setnx: async (k: string, v: string) => {
        if (isPhase(k)) return true;
        return h.deps.cache.setnx(k, v);
      },
      setnxStrict: async (k: string, v: string) => {
        if (isPhase(k)) throw new Error('ETIMEDOUT');
        return h.deps.cache.setnxStrict(k, v);
      },
    };

    const out = await sendBring({ ...h.deps, cache: nodeA }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(rings(h.emits)).toEqual([]);
    expect(h.released).toHaveLength(1);
    expect([...redis.keys()].filter(isPhase)).toEqual([]);
  });

  it('une phase qu’on ne peut écrire à l’arrêt d’un Bring qui sonne : l’arrêt est annoncé', async () => {
    const h = harness();
    await sendBring(h.deps, MOI, AUTRE);
    h.world.bringBlockedAt.at = new Date(NOW);
    const nodeB = { ...h.deps.cache, setnx: async () => true, setnxStrict: async () => { throw new Error('ETIMEDOUT'); } };

    await stopBringsOnBlock({ ...h.deps, cache: nodeB }, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(stops(h.emits)).toEqual([`user:${AUTRE}:bring:stopped`]);
  });
});
