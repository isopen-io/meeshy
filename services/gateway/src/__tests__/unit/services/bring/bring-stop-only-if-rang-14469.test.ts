/**
 * #14469 (contre-audit du Bring, N4) — un « Bring arrêté » ne part que pour un Bring
 * qui a SONNÉ. Un blocage, ou une coupure de réception, qui tombe pendant l'envoi
 * efface le Bring en silence : sans cela, quand c'est l'EXPÉDITEUR qui bloque, le
 * bloqué apprenait qu'un Bring venait d'être tenté vers lui.
 *
 * La décision « sonner » ou « effacer » se prend d'un seul `SETNX` sur la destinée du
 * Bring : celui qui la pose le premier gagne, et l'autre s'y plie.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { sendBring, stopBringsOnBlock, stopBringsOnReceptionCut, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

type Hook = (key: string) => Promise<void>;

const memCache = (beforeSetnx: { current: Hook | null }) => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    getStrict: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => {
      const hook = beforeSetnx.current;
      if (hook) { beforeSetnx.current = null; await hook(k); }
      if (m.has(k)) return false;
      m.set(k, v);
      return true;
    },
    del: async (k: string) => { m.delete(k); },
  };
};

function world() {
  const emits: string[] = [];
  const pushes: Array<{ readonly userId: string; readonly kind: string }> = [];
  const released: string[] = [];
  const blocked = { at: null as Date | null, user: false };
  const notification = new Map<string, Record<string, unknown>>();
  const hook: { current: Hook | null } = { current: null };
  const cache = memCache(hook);
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => (blocked.user ? { id: MOI } : null) },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: blocked.at }) },
      userPreferences: {
        findUnique: async (a: { where: { userId: string } }) => {
          const stored = notification.get(a.where.userId);
          return stored ? { notification: stored } : null;
        },
      },
    } as never,
    cache,
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: { consume: async () => ({ remaining: 2, exceeded: false }), release: async (_p, key) => { released.push(key); } },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}|${ev}`); } }) } as never,
    push: {
      sendToUser: async (p: { userId: string; payload?: { data?: Record<string, unknown> } }) => {
        pushes.push({ userId: p.userId, kind: String(p.payload?.data?.type ?? '') });
        return [];
      },
    } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  const rings = () => emits.filter((e) => e.endsWith('|bring:ring'));
  const stops = () => emits.filter((e) => e.endsWith('|bring:stopped'));
  const stopPushes = () => pushes.filter((p) => p.kind === 'bring_stopped');
  /** Fait tomber `act` juste avant le premier `SETNX` de la DESTINÉE du Bring — entre le rejugement et la sonnerie. */
  const beforeFate = (act: () => Promise<void>) => {
    const arm = async (key: string): Promise<void> => {
      if (!key.startsWith('bring:fate:')) { hook.current = arm; return; }
      await act();
    };
    hook.current = arm;
  };
  return { deps, emits, pushes, released, blocked, notification, cache, rings, stops, stopPushes, beforeFate };
}

const stopKinds = (w: ReturnType<typeof world>) => ({ rings: w.rings(), stops: w.stops(), stopPushes: w.stopPushes() });

describe('#14469 — un « Bring arrêté » ne part que pour un Bring qui a sonné', () => {
  it('l’EXPÉDITEUR bloque pendant l’envoi : rien ne sonne, et le bloqué ne reçoit aucun arrêt', async () => {
    const w = world();
    w.beforeFate(async () => {
      w.blocked.user = true;
      await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(stopKinds(w)).toEqual({ rings: [], stops: [], stopPushes: [] });
    expect(w.released).toHaveLength(1);
  });

  it('l’EXPÉDITEUR bloque pendant le décompte du quota : le Bring inscrit mais pas encore sonné s’efface sans rien annoncer', async () => {
    const w = world();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const deps: BringDeps = { ...w.deps, quota: { ...w.deps.quota, consume: async () => { await gate; return { remaining: 2, exceeded: false }; } } };
    const sending = sendBring(deps, MOI, AUTRE);
    await new Promise((r) => setImmediate(r));
    w.blocked.user = true;
    await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    release();

    expect(await sending).toMatchObject({ ok: false });
    expect(stopKinds(w)).toEqual({ rings: [], stops: [], stopPushes: [] });
  });

  it('le DESTINATAIRE bloque le Bring pendant l’envoi : rien ne sonne, aucun arrêt n’est annoncé', async () => {
    const w = world();
    w.beforeFate(async () => {
      w.blocked.at = new Date(NOW);
      await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    });

    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: false });
    expect(stopKinds(w)).toEqual({ rings: [], stops: [], stopPushes: [] });
  });

  it('la réception coupée pendant l’envoi : rien ne sonne, aucun arrêt n’est annoncé', async () => {
    const w = world();
    w.beforeFate(async () => {
      w.notification.set(AUTRE, { bringEnabled: false });
      await stopBringsOnReceptionCut(w.deps, AUTRE);
    });

    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: false });
    expect(stopKinds(w)).toEqual({ rings: [], stops: [], stopPushes: [] });
  });

  it('A8 repris : un blocage APRÈS la sonnerie arrête toujours le Bring chez le destinataire, et le dit à celui qui bloque seul', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.blocked.user = true;
    await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });

    expect(w.rings()).toEqual([`${ROOMS.user(AUTRE)}|bring:ring`]);
    expect(w.stops().sort()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`, `${ROOMS.user(MOI)}|bring:stopped`].sort());
    expect([...new Set(w.stopPushes().map((p) => p.userId))]).toEqual([AUTRE]);
  });

  it('une destinée effacée en silence ne se rejoue pas : un second relevé n’annonce rien non plus', async () => {
    const w = world();
    w.beforeFate(async () => {
      w.blocked.user = true;
      await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
      await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    });

    await sendBring(w.deps, MOI, AUTRE);

    expect(stopKinds(w)).toEqual({ rings: [], stops: [], stopPushes: [] });
    expect([...w.cache.store.keys()].filter((k) => !k.startsWith('bring:fate:'))).toEqual([]);
  });

  it('Redis en panne au moment du relevé : un setnx replié en mémoire ne vaut pas destinée — l’arrêt d’un Bring qui sonne part', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });
    const down: BringDeps = {
      ...w.deps,
      cache: { ...w.cache, setnx: async () => true, getStrict: async () => { throw new Error('redis not read'); } },
    };

    w.blocked.at = new Date(NOW);
    await stopBringsOnBlock(down, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.stops()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect([...new Set(w.stopPushes().map((p) => p.userId))]).toEqual([AUTRE]);
  });

  it('Redis rendu après un repli : la destinée que Redis tient (ring) l’emporte sur la réclamation mémoire (stop)', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });
    const blip: BringDeps = { ...w.deps, cache: { ...w.cache, setnx: async () => true } };

    w.blocked.at = new Date(NOW);
    await stopBringsOnBlock(blip, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.stops()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
  });

  it('une destinée que l’envoi ne peut pas confirmer ne sonne pas : BRING_UNAVAILABLE, décompte rendu', async () => {
    const w = world();
    const down: BringDeps = { ...w.deps, cache: { ...w.cache, getStrict: async () => { throw new Error('redis not read'); } } };

    expect(await sendBring(down, MOI, AUTRE)).toMatchObject({ ok: false, code: 'BRING_UNAVAILABLE' });
    expect(stopKinds(w)).toEqual({ rings: [], stops: [], stopPushes: [] });
    expect(w.released).toHaveLength(1);
  });
});
