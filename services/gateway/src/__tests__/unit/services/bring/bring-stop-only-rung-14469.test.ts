/**
 * #14469 — un « Bring arrêté » ne part que pour un Bring qui a SONNÉ. Un blocage ou une
 * coupure de réception qui croise l'envoi efface le Bring en silence : celui qui bloque
 * n'est pas alerté d'un Bring qu'il n'a jamais entendu, et le bloqué n'apprend rien.
 * Une pierre tombale par Bring (`bring:fate:<id>`, posée d'un seul `SETNX`) arbitre :
 * la sonnerie et l'arrêt silencieux ne peuvent pas gagner tous les deux.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

type Cache = BringDeps['cache'] & { readonly store: Map<string, string> };

const memCache = (): Cache => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    getStrict: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    del: async (k: string) => { m.delete(k); },
  } as Cache;
};

function world() {
  const emits: string[] = [];
  const pushes: Array<{ readonly userId: string; readonly kind: string }> = [];
  const released: string[] = [];
  const blocked = { at: null as Date | null };
  const notification = new Map<string, Record<string, unknown>>();
  const cache = memCache();
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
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
  const stopped = () => emits.filter((e) => e.endsWith('|bring:stopped'));
  const rung = () => emits.filter((e) => e.endsWith('|bring:ring'));
  const stoppedPushes = () => pushes.filter((p) => p.kind === 'bring_stopped');
  return { deps, emits, pushes, released, blocked, notification, cache, stopped, rung, stoppedPushes };
}

/** L'envoi s'arrête au décompte, le temps que `during` agisse. */
async function crossing(w: ReturnType<typeof world>, during: (deps: BringDeps) => Promise<void>) {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const deps: BringDeps = {
    ...w.deps,
    quota: { ...w.deps.quota, consume: async () => { await gate; return { remaining: 2, exceeded: false }; } },
  };
  const sending = sendBring(deps, MOI, AUTRE);
  await new Promise((r) => setImmediate(r));
  await during(deps);
  release();
  return sending;
}

describe('#14469 — un arrêt n’est annoncé que pour un Bring qui a sonné', () => {
  it('A8 : un blocage posé AVANT la sonnerie efface en silence — ni socket, ni push d’arrêt, à personne', async () => {
    const w = world();
    const out = await crossing(w, async (deps) => {
      w.blocked.at = new Date(NOW);
      await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    });

    expect(out).toMatchObject({ ok: false });
    expect(w.rung()).toEqual([]);
    expect(w.stopped()).toEqual([]);
    expect(w.stoppedPushes()).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect(w.cache.store.size).toBe(0);
  });

  it('l’EXPÉDITEUR qui bloque avant la sonnerie n’apprend rien au bloqué', async () => {
    const w = world();
    const out = await crossing(w, async (deps) => {
      w.blocked.at = new Date(NOW);
      await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    });

    expect(out).toMatchObject({ ok: false });
    expect(w.emits.filter((e) => e.startsWith(`${ROOMS.user(AUTRE)}|`))).toEqual([]);
    expect(w.pushes.filter((p) => p.userId === AUTRE)).toEqual([]);
  });

  it('une coupure de réception qui croise l’envoi efface en silence', async () => {
    const w = world();
    const out = await crossing(w, async (deps) => {
      w.notification.set(AUTRE, { bringEnabled: false });
      await stopBringsOnReceptionCut(deps, AUTRE);
    });

    expect(out).toMatchObject({ ok: false });
    expect(w.rung()).toEqual([]);
    expect(w.stopped()).toEqual([]);
    expect(w.stoppedPushes()).toEqual([]);
    expect(w.cache.store.size).toBe(0);
  });

  it('un arrêt qui gagne la pierre tombale juste avant la sonnerie l’empêche, et le décompte est rendu une fois', async () => {
    const w = world();
    const racing: Cache = {
      ...w.cache,
      setnx: async (k: string, v: string, ttl?: number) => {
        if (k.startsWith('bring:fate:')) {
          w.blocked.at = new Date(NOW);
          await stopBringsOnBlock({ ...w.deps, cache: w.cache }, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
        }
        return w.cache.setnx(k, v, ttl);
      },
    } as Cache;
    const out = await sendBring({ ...w.deps, cache: racing }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(w.rung()).toEqual([]);
    expect(w.stopped()).toEqual([]);
    expect(w.stoppedPushes()).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect(w.cache.store.size).toBe(0);
  });

  it('un Bring qui a SONNÉ puis est bloqué s’arrête chez celui qui bloque, socket et push', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.blocked.at = new Date(NOW);
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.stopped()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect([...new Set(w.stoppedPushes().map((p) => p.userId))]).toEqual([AUTRE]);
    expect(w.cache.store.size).toBe(0);
  });

  it('un arrêt ordinaire d’un Bring qui sonne prévient les deux côtés, comme avant', async () => {
    const w = world();
    const sent = await sendBring(w.deps, MOI, AUTRE);
    if (!sent.ok) throw new Error('le Bring aurait dû sonner');

    expect(await stopBring(w.deps, AUTRE, sent.data.bringId)).toMatchObject({ ok: true });
    expect(w.stopped()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`, `${ROOMS.user(MOI)}|bring:stopped`]);
    expect(w.cache.store.size).toBe(0);
  });

  it('un Bring sonné par un ANCIEN nœud (sans pierre tombale) s’annonce quand il est bloqué', async () => {
    const w = world();
    const sent = await sendBring(w.deps, MOI, AUTRE);
    if (!sent.ok) throw new Error('le Bring aurait dû sonner');
    const legacy = (k: string) => {
      const raw = w.cache.store.get(k);
      if (!raw) return;
      const { fated: _fated, ...rest } = JSON.parse(raw) as Record<string, unknown>;
      w.cache.store.set(k, JSON.stringify(rest));
    };
    legacy(`bring:${sent.data.bringId}`);
    legacy(`bring:pair:${MOI}:${AUTRE}`);
    w.cache.store.delete(`bring:fate:${sent.data.bringId}`);

    w.blocked.at = new Date(NOW);
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.stopped()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
  });

  it('une relecture de la pierre tombale en PANNE annonce l’arrêt d’un Bring qui a sonné', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true });
    const failing: Cache = {
      ...w.cache,
      setnx: async (k: string, v: string, ttl?: number) => (k.startsWith('bring:fate:') ? true : w.cache.setnx(k, v, ttl)),
      getStrict: async (k: string) => { if (k.startsWith('bring:fate:')) throw new Error('redis'); return w.cache.getStrict(k); },
    } as Cache;

    w.blocked.at = new Date(NOW);
    await stopBringsOnBlock({ ...w.deps, cache: failing }, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.stopped()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
  });

  it('un envoi qui ne peut pas relire sa pierre tombale ne sonne pas : BRING_UNAVAILABLE, décompte rendu', async () => {
    const w = world();
    const failing: Cache = {
      ...w.cache,
      getStrict: async (k: string) => { if (k.startsWith('bring:fate:')) throw new Error('redis'); return w.cache.getStrict(k); },
    } as Cache;
    const out = await sendBring({ ...w.deps, cache: failing }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, code: 'BRING_UNAVAILABLE' });
    expect(w.rung()).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect(w.cache.store.size).toBe(0);
  });
});
