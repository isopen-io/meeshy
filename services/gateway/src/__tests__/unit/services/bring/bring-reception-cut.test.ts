/**
 * #14474 — couper « Recevoir des Bring » (`notification.bringEnabled: false`) pendant
 * qu'un Bring sonne l'arrête sur tous les appareils du destinataire, et aucun
 * expéditeur n'en apprend rien : la coupure se sert déjà comme un niveau
 * insuffisant (#14677), l'arrêt ne la trahit pas davantage.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { sendBring, stopBringsOnReceptionCut, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients, redisBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, TIERS, lien } from '../../../helpers/relation-app';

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
  const pushes: Array<{ readonly userId: string; readonly kind: string }> = [];
  const notification = new Map<string, Record<string, unknown>>();
  const cache = memCache();
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: null }) },
      userPreferences: {
        findUnique: async (a: { where: { userId: string } }) => {
          const stored = notification.get(a.where.userId);
          return stored ? { notification: stored } : null;
        },
      },
    } as never,
    cache,
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: { consume: async () => ({ remaining: 2, exceeded: false }), release: async () => undefined },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}|${ev}`); } }) } as never,
    push: {
      sendToUser: async (p: { userId: string; data?: Record<string, unknown> }) => {
        pushes.push({ userId: p.userId, kind: String(p.data?.type ?? '') });
        return [];
      },
    } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  const cut = (userId: string) => notification.set(userId, { bringEnabled: false });
  const stopped = () => emits.filter((e) => e.endsWith('|bring:stopped'));
  return { deps, emits, pushes, cache, cut, stopped };
}

describe('#14474 — couper « Recevoir des Bring » arrête ce qui sonne', () => {
  it('le Bring qui sonne vers moi s’arrête chez moi, et son expéditeur n’en reçoit rien', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.cut(AUTRE);
    await stopBringsOnReceptionCut(w.deps, AUTRE);

    expect(w.stopped()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect(w.emits.filter((e) => e.startsWith(`${ROOMS.user(MOI)}|`))).toEqual([]);
    expect(w.pushes.filter((p) => p.userId === MOI)).toEqual([]);
    expect([...w.cache.store.entries()].filter(([k, v]) => !v.startsWith('stoppe') && !k.startsWith('bring:silence:') && !k.startsWith('bring:linkable:'))).toEqual([]);
  });

  it('tous les Brings en vol vers moi s’arrêtent, quel que soit l’expéditeur', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);
    await sendBring(w.deps, TIERS, AUTRE);

    w.cut(AUTRE);
    await stopBringsOnReceptionCut(w.deps, AUTRE);

    expect(w.stopped()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`, `${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect([...w.cache.store.entries()].filter(([k, v]) => !v.startsWith('stoppe') && !k.startsWith('bring:silence:') && !k.startsWith('bring:linkable:'))).toEqual([]);
  });

  it('un Bring que J’ENVOIE n’est pas touché : la coupure ne vaut que pour ce que je reçois', async () => {
    const w = world();
    await sendBring(w.deps, AUTRE, MOI);

    w.cut(AUTRE);
    await stopBringsOnReceptionCut(w.deps, AUTRE);

    expect(w.stopped()).toEqual([]);
    expect([...w.cache.store.keys()].filter((k) => k.startsWith('bring:pair:'))).toHaveLength(1);
  });

  it('un Bring dont l’envoi croise la coupure ne sonne pas', async () => {
    const w = world();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const deps: BringDeps = { ...w.deps, quota: { consume: async () => { await gate; return { remaining: 2, exceeded: false }; }, release: async () => undefined } };
    const sending = sendBring(deps, MOI, AUTRE);
    await new Promise((r) => setImmediate(r));

    w.cut(AUTRE);
    await stopBringsOnReceptionCut(deps, AUTRE);
    release();
    const out = await sending;

    expect(w.emits.filter((e) => e.endsWith('|bring:ring'))).toEqual([]);
    expect(out).toMatchObject({ ok: false });
    expect([...w.cache.store.entries()].filter(([k, v]) => !v.startsWith('stoppe') && !k.startsWith('bring:silence:') && !k.startsWith('bring:linkable:'))).toEqual([]);
  });

  it('un index des expéditeurs injoignable ne laisse pas sonner : BRING_UNAVAILABLE, rien de posé', async () => {
    const w = world();
    const out = await sendBring({ ...w.deps, recipients: { ...memoryBringRecipients(() => NOW.getTime()), add: async () => { throw new Error('redis'); } } }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, code: 'BRING_UNAVAILABLE' });
    expect(w.emits).toEqual([]);
    expect([...w.cache.store.entries()].filter(([, v]) => !v.startsWith('stoppe'))).toEqual([]);
  });

  it('une réception rouverte avant la relecture n’arrête rien', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);

    await stopBringsOnReceptionCut(w.deps, AUTRE);

    expect(w.stopped()).toEqual([]);
    expect([...w.cache.store.keys()].filter((k) => k.startsWith('bring:pair:'))).toHaveLength(1);
  });
});

describe('#14474 — l’index des expéditeurs', () => {
  it('rend chaque expéditeur une fois, et l’oublie à la fin de la fenêtre', async () => {
    let now = NOW.getTime();
    const index = memoryBringRecipients(() => now);
    await index.add(AUTRE, MOI, 60);
    await index.add(AUTRE, MOI, 60);
    await index.add(AUTRE, TIERS, 60);

    expect([...(await index.senders(AUTRE))].sort()).toEqual([MOI, TIERS].sort());
    expect(await index.senders(MOI)).toEqual([]);
    now += 61_000;
    expect(await index.senders(AUTRE)).toEqual([]);
  });

  it('sous Redis : SADD + EXPIRE en une transaction, SMEMBERS à la relecture', async () => {
    const calls: string[] = [];
    const multi = {
      sadd: (key: string, member: string) => { calls.push(`sadd ${key} ${member}`); return multi; },
      expire: (key: string, ttl: number) => { calls.push(`expire ${key} ${ttl}`); return multi; },
      exec: async () => [[null, 1], [null, 1]],
    };
    const client = {
      multi: () => multi,
      smembers: async (key: string) => { calls.push(`smembers ${key}`); return [MOI]; },
      hkeys: async (key: string) => { calls.push(`hkeys ${key}`); return [`${MOI}:b1`]; },
    };
    const index = redisBringRecipients(client as never);

    await index.add(AUTRE, MOI, 60);
    expect(await index.senders(AUTRE)).toEqual([MOI]);
    expect(calls).toEqual([`sadd bring:to:${AUTRE} ${MOI}`, `expire bring:to:${AUTRE} 60`, `smembers bring:to:${AUTRE}`, `hkeys bring:live:${AUTRE}`]);
  });

  it('sous Redis : une commande refusée dans la transaction fait échouer l’inscription', async () => {
    const multi = { sadd: () => multi, expire: () => multi, exec: async () => [[new Error('OOM'), null], [null, 1]] };
    const index = redisBringRecipients({ multi: () => multi } as never);

    await expect(index.add(AUTRE, MOI, 60)).rejects.toThrow('OOM');
  });
});
