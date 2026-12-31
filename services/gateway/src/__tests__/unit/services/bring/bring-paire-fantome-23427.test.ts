/**
 * #23427 — une réclamation de paire dont la réponse s'est perdue ne laisse pas de fantôme.
 *
 * `setnxStrict` peut écrire sur Redis puis perdre sa réponse : l'envoi se dit indisponible
 * (503), mais la paire restait posée deux minutes. Le second appui rendait alors 200 pour un
 * Bring qui n'a jamais sonné, et un blocage de l'expéditeur notifiait le bloqué « dans le
 * doute ». Le retrait relit la paire sur Redis (`getStrict`) et ne l'efface que si elle porte
 * SON identifiant : une lecture locale (cache froid, repli mémoire) ne la voyait pas.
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

const redisOnly = () => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async () => null,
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

type Cache = ReturnType<typeof redisOnly>;

function world(overrides: { readonly cache?: (base: Cache) => Partial<Cache>; readonly recipientsFail?: boolean } = {}) {
  const emits: string[] = [];
  const pushes: string[] = [];
  const base = redisOnly();
  const cache = { ...base, ...(overrides.cache?.(base) ?? {}) };
  const recipients = memoryBringRecipients(() => NOW.getTime());
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: null }) },
      userPreferences: { findUnique: async () => null },
    } as never,
    cache,
    recipients: overrides.recipientsFail ? { ...recipients, add: async () => { throw new Error('redis down'); } } : recipients,
    quota: { consume: async () => ({ remaining: 2, exceeded: false }), release: async () => undefined },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}:${ev}`); } }) } as never,
    push: { sendToUser: async () => { pushes.push('push'); return []; } } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  return { deps, emits, pushes, store: base.store };
}

const pairs = (store: Map<string, string>) => [...store.keys()].filter((k) => k.startsWith('bring:pair:'));

describe('#23427 — une paire réclamée sans réponse ne reste pas posée', () => {
  it('SET NX écrit puis perd sa réponse ⇒ 503, et aucune paire ne reste sur Redis', async () => {
    const { deps, store } = world({ cache: (base) => ({
      setnxStrict: async (k: string, v: string) => { await base.setnxStrict(k, v); throw new Error('reply lost'); },
    }) });

    expect(await sendBring(deps, MOI, AUTRE)).toMatchObject({ ok: false, status: 503 });
    expect(pairs(store)).toEqual([]);
  });

  it('après une réponse perdue, le second appui sonne VRAIMENT (201), il ne rend pas un Bring fantôme', async () => {
    let lost = true;
    const { deps, emits } = world({ cache: (base) => ({
      setnxStrict: async (k: string, v: string) => {
        const won = await base.setnxStrict(k, v);
        if (lost) { lost = false; throw new Error('reply lost'); }
        return won;
      },
    }) });
    await sendBring(deps, MOI, AUTRE);

    expect(await sendBring(deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });
    expect(emits).toEqual([`user:${AUTRE}:bring:ring`]);
  });

  it('après une réponse perdue, un blocage de l’expéditeur ne notifie personne', async () => {
    const { deps, emits, pushes } = world({ cache: (base) => ({
      setnxStrict: async (k: string, v: string) => { await base.setnxStrict(k, v); throw new Error('reply lost'); },
    }) });
    await sendBring(deps, MOI, AUTRE);

    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(emits).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it('un retrait après réclamation relit la paire sur Redis : une lecture locale aveugle ne la laisse pas', async () => {
    const { deps, store } = world({ recipientsFail: true });

    expect(await sendBring(deps, MOI, AUTRE)).toMatchObject({ ok: false, status: 503 });
    expect(pairs(store)).toEqual([]);
  });

  it('le retrait n’efface pas la paire d’un AUTRE Bring', async () => {
    const { deps, store } = world({ cache: (base) => ({
      setnxStrict: async (k: string, v: string) => {
        base.store.set(k, JSON.stringify({ ...JSON.parse(v), bringId: 'autre' }));
        throw new Error('reply lost');
      },
    }) });
    await sendBring(deps, MOI, AUTRE);

    expect(pairs(store)).toHaveLength(1);
  });
});
