/**
 * #14441 — les témoins adversariaux de l'audit du Bring, repris au lot : le compteur
 * injoignable ferme (M7), un blocage acquitté pendant l'envoi empêche la sonnerie (M2),
 * une écriture d'état qui échoue rend le décompte (m7).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { sendBring, stopBringsOnBlock, stopBringsOnReceptionCut, type BringDeps } from '../../../../services/bring/bringService';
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

describe('#14441 — le Bring sous concurrence et en panne', () => {
  it('M7 : un compteur injoignable FERME — BRING_UNAVAILABLE, aucun son, la paire est libérée', async () => {
    const { deps, emits, cache } = depsWith({ blocked: { at: null }, quota: { consume: async () => null, release: async () => undefined } });
    const out = await sendBring(deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, code: 'BRING_UNAVAILABLE', status: 503 });
    expect(emits).toEqual([]);
    expect(cache.store.size).toBe(0);
  });

  it('M2 : un blocage du Bring acquitté PENDANT l’envoi empêche la sonnerie, et le décompte est rendu', async () => {
    const blocked = { at: null as Date | null };
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { deps, emits, released } = depsWith({
      blocked,
      quota: { consume: async () => { await gate; return { remaining: 2, exceeded: false }; }, release: async (_p, key) => { released.push(key); } },
    });
    const sending = sendBring(deps, MOI, AUTRE);
    await new Promise((r) => setImmediate(r));
    blocked.at = new Date(NOW);
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    release();
    const out = await sending;

    expect(emits.filter((e) => e.endsWith('bring:ring'))).toEqual([]);
    expect(out).toMatchObject({ ok: false });
    expect(released).toHaveLength(1);
  });

  it('m7 : l’écriture de l’état échoue après le décompte ⇒ décompte rendu, paire libérée, aucun son', async () => {
    const { deps, emits, released, cache } = depsWith({ blocked: { at: null } });
    // L’état s’écrit par `setStrict` (#14470) : c’est lui qui échoue, pas `set` ; l’envoi rend alors
    // `503 BRING_UNAVAILABLE` au lieu de relancer.
    const failing = { ...cache, setStrict: jest.fn(async (k: string, v: string) => {
      if (/^bring:[0-9a-f]{24}$/.test(k)) throw new Error('redis');
      await cache.setStrict(k, v);
    }) };
    const out = await sendBring({ ...deps, cache: failing }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(released).toHaveLength(1);
    expect(cache.store.size).toBe(0);
    expect(emits).toEqual([]);
  });

  describe('#14469 — un arrêt ne se notifie que pour un Bring qui a SONNÉ', () => {
    const heldSend = (blocked: { at: Date | null }) => {
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const made = depsWith({
        blocked,
        quota: { consume: async () => { await gate; return { remaining: 2, exceeded: false }; }, release: async () => undefined },
      });
      return { ...made, release };
    };

    it('A8 : l’expéditeur bloque AVANT la sonnerie ⇒ le bloqué ne reçoit ni « bring:stopped » ni push d’arrêt', async () => {
      const blocked = { at: null as Date | null };
      const { deps, emits, pushes, release, cache } = heldSend(blocked);
      const sending = sendBring(deps, MOI, AUTRE);
      await new Promise((r) => setImmediate(r));
      blocked.at = new Date(NOW);
      await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
      release();
      await sending;

      expect(emits).toEqual([]);
      expect(pushes).toEqual([]);
      expect(cache.store.size).toBe(0);
    });

    it('le destinataire bloque le Bring AVANT la sonnerie ⇒ effacement silencieux, chez personne', async () => {
      const blocked = { at: null as Date | null };
      const { deps, emits, pushes, release } = heldSend(blocked);
      const sending = sendBring(deps, MOI, AUTRE);
      await new Promise((r) => setImmediate(r));
      blocked.at = new Date(NOW);
      await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
      release();
      await sending;

      expect(emits).toEqual([]);
      expect(pushes).toEqual([]);
    });

    it('un blocage APRÈS la sonnerie arrête toujours chez le destinataire, et rien ne part vers le bloqué', async () => {
      const { deps, emits, pushes, cache } = depsWith({ blocked: { at: null } });
      await sendBring(deps, MOI, AUTRE);
      emits.length = 0;
      pushes.length = 0;
      await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

      expect(emits).toEqual([`user:${AUTRE}:bring:stopped`]);
      expect(pushes.length).toBeGreaterThan(0);
      expect([...cache.store.entries()]).toEqual([
        [expect.stringMatching(/^bring:phase:/), 'stoppe-tu'],
        // #26050 — on répond encore à un Bring arrêté : ce lien survit à l'arrêt.
        [expect.stringMatching(/^bring:linkable:[0-9a-f]{24}$/), expect.stringContaining(`"fromUserId":"${MOI}","toUserId":"${AUTRE}"`)],
        [expect.stringMatching(/^bring:silence:[0-9a-f]{24}$/), JSON.stringify({ fromUserId: MOI, toUserId: AUTRE, rang: true })],
        [`bring:silence:pair:${MOI}:${AUTRE}`, expect.stringContaining(`"fromUserId":"${MOI}","toUserId":"${AUTRE}"`)],
      ]);
    });

    it('couper « Recevoir des Bring » avant la sonnerie n’envoie aucun arrêt', async () => {
      const blocked = { at: null as Date | null };
      const { deps, emits, pushes, release } = heldSend(blocked);
      const sending = sendBring(deps, MOI, AUTRE);
      await new Promise((r) => setImmediate(r));
      blocked.at = new Date(NOW);
      await stopBringsOnReceptionCut(
        { ...deps, prisma: { ...deps.prisma, userPreferences: { findUnique: async () => ({ notification: { bringEnabled: false } }) } } as never },
        AUTRE,
      );
      release();
      await sending;

      expect(emits).toEqual([]);
      expect(pushes).toEqual([]);
    });
  
    it('un arrêt entre le rejugement et la marque ⇒ silence, et aucune sonnerie', async () => {
      const { deps, emits, pushes, cache } = depsWith({ blocked: { at: null } });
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

    it('un arrêt entre la marque et la relecture ⇒ jamais de sonnerie sans arrêt', async () => {
      const { deps, emits, cache } = depsWith({ blocked: { at: null } });
      const hooked = { ...cache, setStrict: async (k: string, v: string) => {
        await cache.setStrict(k, v);
        if (k.startsWith('bring:rang:')) await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
      } };
      await sendBring({ ...deps, cache: hooked }, MOI, AUTRE);

      expect(emits.filter((e) => e.endsWith('bring:ring'))).toEqual([]);
      expect(emits.every((e) => e.startsWith(`user:${AUTRE}:`))).toBe(true);
    });

    it('une marque illisible (Redis en panne) ⇒ l’arrêt est notifié : une sonnerie partie ne continue jamais', async () => {
      const { deps, emits, cache } = depsWith({ blocked: { at: null } });
      await sendBring(deps, MOI, AUTRE);
      emits.length = 0;
      const failing = {
        ...cache,
        getStrict: async (k: string) => { if (k.startsWith('bring:pair:')) return cache.getStrict(k); throw new Error('redis'); },
        swapStrict: async () => { throw new Error('redis'); },
        swapUnlessStrict: async () => { throw new Error('redis'); },
      };
      await expect(stopBringsOnBlock({ ...deps, cache: failing }, { blockerId: AUTRE, blockedId: MOI, scope: 'user' })).rejects.toThrow('redis');

      expect(emits).toEqual([`user:${AUTRE}:bring:stopped`]);
    });

    it('une paire qu’on n’a pas pu effacer ⇒ l’arrêt est notifié, la sonnerie qui suivrait est couverte', async () => {
      const { deps, emits, cache } = depsWith({ blocked: { at: null } });
      await sendBring(deps, MOI, AUTRE);
      cache.store.forEach((_v, k) => { if (k.startsWith('bring:rang:')) cache.store.delete(k); });
      emits.length = 0;
      const stuck = { ...cache,
        del: async (k: string) => { if (!k.startsWith('bring:pair:')) cache.store.delete(k); },
        delStrict: async (k: string) => { if (!k.startsWith('bring:pair:')) cache.store.delete(k); },
      };
      await stopBringsOnBlock({ ...deps, cache: stuck }, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

      expect(emits).toEqual([`user:${AUTRE}:bring:stopped`]);
    });

    it('un Bring posé par une passerelle d’avant la marque (déploiement progressif) qui sonne ⇒ un blocage l’arrête et le notifie', async () => {
      const { deps, emits, cache } = depsWith({ blocked: { at: null } });
      await sendBring(deps, MOI, AUTRE);
      const legacy = (raw: string): string => {
        const { marked: _marked, phased: _phased, ...rest } = JSON.parse(raw) as Record<string, unknown>;
        return JSON.stringify(rest);
      };
      [...cache.store.keys()].filter((k) => k.startsWith('bring:rang:') || k.startsWith('bring:phase:')).forEach((k) => cache.store.delete(k));
      [...cache.store.entries()].filter(([k]) => k.startsWith('bring:')).forEach(([k, v]) => cache.store.set(k, legacy(v)));
      emits.length = 0;
      await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

      expect(emits).toEqual([`user:${AUTRE}:bring:stopped`]);
    });

    it('une marque qu’on n’a pas pu écrire ⇒ aucune sonnerie, décompte rendu', async () => {
      const { deps, emits, released, cache } = depsWith({ blocked: { at: null } });
      const failing = { ...cache, setStrict: async (k: string, v: string) => {
        if (k.startsWith('bring:rang:')) throw new Error('redis');
        await cache.setStrict(k, v);
      } };
      await expect(sendBring({ ...deps, cache: failing }, MOI, AUTRE)).rejects.toThrow('redis');

      expect(emits).toEqual([]);
      expect(released).toHaveLength(1);
      expect(cache.store.size).toBe(0);
    });
  });
});
