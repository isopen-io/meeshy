/**
 * #14469 — un arrêt n'est annoncé que pour un Bring qui a SONNÉ. Un blocage (ou une
 * coupure de réception) qui tombe pendant l'envoi efface le Bring en silence : ni
 * `bring:stopped`, ni push d'arrêt, et le bloqué n'apprend pas qu'un Bring venait
 * d'être tenté. Une pierre tombale relue juste avant la sonnerie ferme la course
 * entre le rejugement de l'envoi et l'arrêt (témoin A8 du contre-audit, repris).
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

type Hook = (key: string) => Promise<void>;
type Hooks = { beforeSet?: Hook; afterSet?: Hook; failStrict?: (op: 'get' | 'set', key: string) => boolean };

const memCache = (hooks: Hooks) => {
  const m = new Map<string, string>();
  const set = async (k: string, v: string) => {
    await hooks.beforeSet?.(k);
    m.set(k, v);
    await hooks.afterSet?.(k);
  };
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    set,
    getStrict: async (k: string) => {
      if (hooks.failStrict?.('get', k)) throw new Error('redis muet');
      return m.get(k) ?? null;
    },
    setStrict: async (k: string, v: string) => {
      if (hooks.failStrict?.('set', k)) throw new Error('redis muet');
      await set(k, v);
    },
    setnx: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    del: async (k: string) => { m.delete(k); },
  };
};

function world(hooks: Hooks = {}) {
  const emits: string[] = [];
  const pushes: Array<{ readonly userId: string; readonly kind: string }> = [];
  const released: string[] = [];
  const blocked = { user: false, bring: false };
  const notification = new Map<string, Record<string, unknown>>();
  const cache = memCache(hooks);
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => (blocked.user ? { id: MOI } : null) },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: blocked.bring ? new Date(NOW) : null }) },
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
  const rings = () => emits.filter((e) => e.endsWith('|bring:ring'));
  const stops = () => emits.filter((e) => e.endsWith('|bring:stopped'));
  return { deps, emits, pushes, released, blocked, notification, cache, rings, stops };
}

const isStateWrite = (key: string) => /^bring:[0-9a-f]{24}$/.test(key);

describe('#14469 — un arrêt n’est annoncé que pour un Bring qui a sonné', () => {
  it('l’expéditeur bloque le destinataire pendant l’envoi : le bloqué n’apprend rien, rien ne sonne, le décompte est rendu', async () => {
    let fired = false;
    const w = world({
      afterSet: async (key) => {
        if (fired || !isStateWrite(key)) return;
        fired = true;
        w.blocked.user = true;
        await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
      },
    });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(w.rings()).toEqual([]);
    expect(w.stops()).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
  });

  it('le destinataire bloque le Bring pendant l’envoi : aucun « Bring arrêté » pour une sonnerie qui n’a pas eu lieu', async () => {
    let fired = false;
    const w = world({
      afterSet: async (key) => {
        if (fired || !isStateWrite(key)) return;
        fired = true;
        w.blocked.bring = true;
        await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
      },
    });

    await sendBring(w.deps, MOI, AUTRE);

    expect(w.rings()).toEqual([]);
    expect(w.stops()).toEqual([]);
    expect(w.pushes).toEqual([]);
  });

  it('A8 : un blocage acquitté APRÈS le rejugement mais avant la sonnerie — la pierre tombale retient la sonnerie, en silence', async () => {
    let fired = false;
    const w = world({
      beforeSet: async (key) => {
        if (fired || !key.startsWith('bring:ringing:')) return;
        fired = true;
        w.blocked.user = true;
        await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
      },
    });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(fired).toBe(true);
    expect(out).toMatchObject({ ok: false, status: 403, code: 'BRING_NOT_ALLOWED' });
    expect(w.rings()).toEqual([]);
    expect(w.stops()).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect([...w.cache.store.keys()].filter((k) => k.startsWith('bring:pair:') || isStateWrite(k))).toEqual([]);
  });

  it('une coupure de réception pendant l’envoi n’annonce aucun arrêt au destinataire', async () => {
    let fired = false;
    const w = world({
      beforeSet: async (key) => {
        if (fired || !key.startsWith('bring:ringing:')) return;
        fired = true;
        w.notification.set(AUTRE, { bringEnabled: false });
        await stopBringsOnReceptionCut(w.deps, AUTRE);
      },
    });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(fired).toBe(true);
    expect(out).toMatchObject({ ok: false });
    expect(w.rings()).toEqual([]);
    expect(w.stops()).toEqual([]);
    expect(w.pushes).toEqual([]);
  });

  it('un arrêt qui tombe ENTRE la marque et la relecture de la pierre : il est annoncé, et rien ne sonne', async () => {
    let fired = false;
    const w = world({
      afterSet: async (key) => {
        if (fired || !key.startsWith('bring:ringing:')) return;
        fired = true;
        w.blocked.bring = true;
        await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
      },
    });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(fired).toBe(true);
    expect(out).toMatchObject({ ok: false, status: 403, code: 'BRING_NOT_ALLOWED' });
    expect(w.rings()).toEqual([]);
    expect(w.stops()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect(w.emits.filter((e) => e.startsWith(`${ROOMS.user(MOI)}|`))).toEqual([]);
    expect(w.released).toHaveLength(1);
  });

  it('le magasin partagé muet à la pose de la marque : rien ne sonne, 503, décompte rendu', async () => {
    const w = world({ failStrict: (op, key) => op === 'set' && key.startsWith('bring:ringing:') });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(w.rings()).toEqual([]);
    expect(w.released).toHaveLength(1);
  });

  it('le magasin partagé muet à la relecture de la pierre : rien ne sonne, 503', async () => {
    const w = world({ failStrict: (op, key) => op === 'get' && key.startsWith('bring:stopped:') });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(w.rings()).toEqual([]);
  });

  it('une pierre tombale qui ne s’écrit pas dans le magasin partagé : l’arrêt est annoncé quand même', async () => {
    const w = world({ failStrict: (op, key) => op === 'set' && key.startsWith('bring:stopped:') });
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.blocked.bring = true;
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.stops()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
  });

  it('une marque qui ne se lit pas : l’arrêt est annoncé quand même', async () => {
    const w = world({ failStrict: (op, key) => op === 'get' && key.startsWith('bring:ringing:') });
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.blocked.bring = true;
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.stops()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
  });

  it('l’expéditeur annule AVANT la sonnerie (identifiant tenu d’un second appui) : rien ne sonne, le destinataire n’apprend rien', async () => {
    let fired = false;
    let cancelled: unknown;
    const w = world({
      beforeSet: async (key) => {
        if (fired || !key.startsWith('bring:ringing:')) return;
        fired = true;
        const again = await sendBring(w.deps, MOI, AUTRE);
        const bringId = again.ok ? again.data.bringId : '';
        cancelled = await stopBring(w.deps, MOI, bringId);
      },
    });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(fired).toBe(true);
    expect(cancelled).toMatchObject({ ok: true, status: 200 });
    expect(out).toMatchObject({ ok: false });
    expect(w.rings()).toEqual([]);
    expect(w.stops()).toEqual([`${ROOMS.user(MOI)}|bring:stopped`]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
  });

  it('un Bring qui a SONNÉ puis est bloqué s’arrête toujours chez le destinataire et chez celui qui bloque', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.blocked.bring = true;
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.rings()).toEqual([`${ROOMS.user(AUTRE)}|bring:ring`]);
    expect(w.stops()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect(w.pushes.filter((p) => p.userId === MOI)).toEqual([]);
  });
});
