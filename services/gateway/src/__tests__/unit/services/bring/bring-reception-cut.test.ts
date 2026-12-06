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
    set: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    del: async (k: string) => { m.delete(k); },
    keys: async (pattern: string) => {
      const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
      return [...m.keys()].filter((k) => regex.test(k));
    },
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
    expect(w.cache.store.size).toBe(0);
  });

  it('tous les Brings en vol vers moi s’arrêtent, quel que soit l’expéditeur', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);
    await sendBring(w.deps, TIERS, AUTRE);

    w.cut(AUTRE);
    await stopBringsOnReceptionCut(w.deps, AUTRE);

    expect(w.stopped()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`, `${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect(w.cache.store.size).toBe(0);
  });

  it('un Bring que J’ENVOIE n’est pas touché : la coupure ne vaut que pour ce que je reçois', async () => {
    const w = world();
    await sendBring(w.deps, AUTRE, MOI);

    w.cut(AUTRE);
    await stopBringsOnReceptionCut(w.deps, AUTRE);

    expect(w.stopped()).toEqual([]);
    expect(w.cache.store.size).toBe(2);
  });

  it('une réception rouverte avant la relecture n’arrête rien', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);

    await stopBringsOnReceptionCut(w.deps, AUTRE);

    expect(w.stopped()).toEqual([]);
    expect(w.cache.store.size).toBe(2);
  });
});
