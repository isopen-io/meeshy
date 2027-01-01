/**
 * #23346 — un blocage arrête toujours un Bring qui sonne, même si sa marque a disparu.
 *
 * La marque « a sonné » (#14469) avait un TTL, donc la production (`volatile-lru`) pouvait
 * l'évincer : un blocage la lisait absente et taisait l'arrêt d'une sonnerie partie. La
 * marque s'inverse : l'envoi pose « en attente » AVANT de réclamer la paire et la remplace
 * par « a sonné » juste avant la sonnerie ; seul « en attente » LU autorise le silence.
 * Et la paire se réclame et se relit sur Redis seul : un magasin partagé muet refuse.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBringsOnBlock, type BringDeps } from '../../../../services/bring/bringService';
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

function world() {
  const emits: string[] = [];
  const pushes: string[] = [];
  const released: string[] = [];
  const cache = memCache();
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: null }) },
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
  };
  return { deps, emits, pushes, released, cache };
}

const keysOf = (store: Map<string, string>, prefix: string) => [...store.keys()].filter((k) => k.startsWith(prefix));

describe('#23346 — la marque perdue ne tait jamais l’arrêt d’une sonnerie', () => {
  it('un Bring qui sonne dont la marque a été évincée ⇒ le blocage de l’expéditeur l’arrête chez le destinataire', async () => {
    const { deps, emits, pushes, cache } = world();
    expect(await sendBring(deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });
    [...keysOf(cache.store, 'bring:rang:'), ...keysOf(cache.store, 'bring:phase:')].forEach((k) => cache.store.delete(k));
    emits.length = 0;
    pushes.length = 0;

    await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });

    expect(emits).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
    expect(pushes).not.toEqual([]);
  });

  it('un Bring qui sonne garde la marque des passerelles d’avant (déploiement progressif) : elles l’arrêtent aussi', async () => {
    const { deps, cache } = world();
    await sendBring(deps, MOI, AUTRE);

    expect(keysOf(cache.store, 'bring:rang:')).toHaveLength(1);
  });

  it('un Bring posé par une passerelle à marque « a sonné » seule garde sa lecture : marque absente ⇒ silence', async () => {
    const { deps, emits, cache } = world();
    await sendBring(deps, MOI, AUTRE);
    const older = (raw: string): string => {
      const { phased: _phased, ...rest } = JSON.parse(raw) as Record<string, unknown>;
      return JSON.stringify(rest);
    };
    [...cache.store.entries()].filter(([k]) => k.startsWith('bring:') && !k.startsWith('bring:rang:') && !k.startsWith('bring:phase:'))
      .forEach(([k, v]) => cache.store.set(k, older(v)));
    keysOf(cache.store, 'bring:phase:').forEach((k) => cache.store.delete(k));
    keysOf(cache.store, 'bring:rang:').forEach((k) => cache.store.delete(k));
    emits.length = 0;

    await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });

    expect(emits).toEqual([]);
  });

  it('un blocage posé avant la sonnerie reste muet (la marque « en attente » se lit)', async () => {
    const { deps, emits, pushes, cache } = world();
    const hooked = { ...cache, setStrict: async (k: string, v: string) => {
      if (k.startsWith('bring:rang:')) await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
      await cache.setStrict(k, v);
    } };
    const out = await sendBring({ ...deps, cache: hooked }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(emits).toEqual([]);
    expect(pushes).toEqual([]);
    expect(cache.store.size).toBe(0);
  });
});

describe('#23346 — la paire se réclame et se relit sur Redis seul', () => {
  it('un magasin partagé muet à la réclamation ⇒ BRING_UNAVAILABLE, rien de décompté, rien qui reste', async () => {
    const { deps, emits, released, cache } = world();
    const mute = { ...cache, setnxStrict: async () => { throw new Error('redis'); } };
    const out = await sendBring({ ...deps, cache: mute }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(emits).toEqual([]);
    expect(released).toEqual([]);
    expect(cache.store.size).toBe(0);
  });

  it('une marque « en attente » qu’on n’a pas pu écrire ⇒ BRING_UNAVAILABLE avant toute réclamation', async () => {
    const { deps, emits, released, cache } = world();
    const mute = { ...cache, setStrict: async () => { throw new Error('redis'); } };
    const out = await sendBring({ ...deps, cache: mute }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(emits).toEqual([]);
    expect(released).toEqual([]);
    expect(cache.store.size).toBe(0);
  });

  it('une paire effacée sur Redis par une autre passerelle, encore lue en mémoire ici ⇒ aucune sonnerie', async () => {
    const { deps, emits, cache } = world();
    let stale: string | null = null;
    const split = {
      ...cache,
      get: async (k: string) => (k.startsWith('bring:pair:') && stale !== null ? stale : cache.get(k)),
      setStrict: async (k: string, v: string) => {
        await cache.setStrict(k, v);
        if (!k.startsWith('bring:rang:')) return;
        const pair = keysOf(cache.store, 'bring:pair:')[0];
        stale = cache.store.get(pair) ?? null;
        cache.store.delete(pair);
      },
    };
    await sendBring({ ...deps, cache: split }, MOI, AUTRE);

    expect(emits.filter((e) => e.endsWith('bring:ring'))).toEqual([]);
  });

  it('une marque « a sonné » qu’on n’a pas pu écrire ⇒ aucune sonnerie, décompte rendu', async () => {
    const { deps, emits, released, cache } = world();
    const failing = { ...cache, advanceStrict: async () => { throw new Error('redis'); } };
    await expect(sendBring({ ...deps, cache: failing }, MOI, AUTRE)).rejects.toThrow('redis');

    expect(emits).toEqual([]);
    expect(released).toHaveLength(1);
    expect(cache.store.size).toBe(0);
  });
});

describe('#23346 — l’arrêt ne dépend ni d’un effacement ni d’une lecture qui retombent sur la mémoire', () => {
  it('un effacement de la paire perdu en route pendant l’envoi ⇒ l’arrêt muet empêche toute sonnerie', async () => {
    const { deps, emits, cache } = world();
    const stuck = {
      ...cache,
      del: async (k: string) => { if (!k.startsWith('bring:pair:')) cache.store.delete(k); },
      delStrict: async (k: string) => { if (k.startsWith('bring:pair:')) throw new Error('redis'); cache.store.delete(k); },
      setStrict: async (k: string, v: string) => {
        if (k.startsWith('bring:rang:')) await expect(stopBringsOnBlock({ ...deps, cache: stuck }, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' })).rejects.toThrow('redis');
        await cache.setStrict(k, v);
      },
    };
    await sendBring({ ...deps, cache: stuck }, MOI, AUTRE);

    expect(emits.filter((e) => e.endsWith('bring:ring'))).toEqual([]);
  });

  it('une paire illisible sur Redis à l’arrêt ⇒ l’arrêt échoue bruyamment, il ne conclut pas « aucun Bring »', async () => {
    const { deps, cache } = world();
    await sendBring(deps, MOI, AUTRE);
    const mute = { ...cache, get: async () => null, getStrict: async () => { throw new Error('redis'); } };

    await expect(stopBringsOnBlock({ ...deps, cache: mute }, { blockerId: AUTRE, blockedId: MOI, scope: 'user' })).rejects.toThrow('redis');
  });

  it('une phase qu’on n’a pas pu sceller à l’arrêt ⇒ l’arrêt est notifié, PUIS l’échec remonte pour être journalisé', async () => {
    const { deps, emits, cache } = world();
    await sendBring(deps, MOI, AUTRE);
    emits.length = 0;
    const mute = { ...cache, swapUnlessStrict: async () => { throw new Error('redis'); } };

    await expect(stopBringsOnBlock({ ...deps, cache: mute }, { blockerId: MOI, blockedId: AUTRE, scope: 'user' })).rejects.toThrow('redis');
    expect(emits).toContain(`user:${AUTRE}:bring:stopped`);
  });

  it('un raté passager du scellement se rejoue : l’envoi en cours ne peut plus sonner', async () => {
    const { deps, emits, cache } = world();
    let failures = 1;
    const flaky = { ...cache, swapUnlessStrict: async (k: string, v: string, keep: readonly string[]) => {
      if (failures-- > 0) throw new Error('redis');
      return cache.swapUnlessStrict(k, v, keep);
    } };
    const hooked = { ...cache, setStrict: async (k: string, v: string) => {
      if (k.startsWith('bring:rang:')) await stopBringsOnBlock({ ...deps, cache: flaky }, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
      await cache.setStrict(k, v);
    } };
    await sendBring({ ...deps, cache: hooked }, MOI, AUTRE);

    expect(emits).toEqual([]);
  });

  it('un Bring retiré par son envoi ne laisse pas un arrêt concurrent notifier faute de phase', async () => {
    const { deps, emits, cache } = world();
    const watching = { ...cache,
      del: async (k: string) => {
        if (k.startsWith('bring:pair:')) await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
        await cache.del(k);
      },
      delStrict: async (k: string) => {
        if (k.startsWith('bring:pair:')) await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
        await cache.delStrict(k);
      },
    };
    await sendBring({ ...deps, cache: watching, quota: { consume: async () => null, release: async () => undefined } }, MOI, AUTRE);

    expect(emits).toEqual([]);
  });
});
