/**
 * #14469 — un arrêt n'est annoncé que pour un Bring qui a SONNÉ. Un blocage, ou une
 * coupure de « Recevoir des Bring », qui tombe pendant la phase d'envoi efface le Bring
 * en silence : personne n'apprend qu'un Bring venait d'être tenté — surtout pas le
 * bloqué, quand c'est l'expéditeur qui bloque. La marque « sonne » est un ARBITRE
 * (`SETNX`) entre l'envoi et l'arrêt : qui la prend décide, l'autre s'incline.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import {
  sendBring,
  stopBringsOnBlock,
  stopBringsOnReceptionCut,
  type BringDeps,
} from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string, blockedUserIds: readonly string[]) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null, blockedUserIds,
});

const memCache = () => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string, _ttl?: number) => { m.set(k, v); },
    setnx: async (k: string, v: string, _ttl?: number) => { if (m.has(k)) return false; m.set(k, v); return true; },
    del: async (k: string) => { m.delete(k); },
  };
};

type World = ReturnType<typeof world>;

function world() {
  const emits: string[] = [];
  const pushes: Array<{ readonly userId: string; readonly kind: string }> = [];
  const released: string[] = [];
  const blocks = new Map<string, string[]>();
  const bringBlocked = { at: null as Date | null };
  const notification = new Map<string, Record<string, unknown>>();
  const cache = memCache();
  let gate: Promise<void> = Promise.resolve();
  let open: () => void = () => undefined;

  const blockedBy = (id: string) => blocks.get(id) ?? [];
  const deps: BringDeps = {
    prisma: {
      user: {
        findUnique: async (a: { where: { id: string } }) => user(a.where.id, blockedBy(a.where.id)),
        findFirst: async (a: { where: { OR: ReadonlyArray<{ id: string; blockedUserIds: { has: string } }> } }) => {
          const hit = a.where.OR.find((c) => blockedBy(c.id).includes(c.blockedUserIds.has));
          return hit ? { id: hit.id } : null;
        },
      },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: bringBlocked.at }) },
      userPreferences: {
        findUnique: async (a: { where: { userId: string } }) => {
          const stored = notification.get(a.where.userId);
          return stored ? { notification: stored } : null;
        },
      },
    } as never,
    cache,
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: {
      consume: async () => { await gate; return { remaining: 2, exceeded: false }; },
      release: async (_perDay, key) => { released.push(key); },
    },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}|${ev}`); } }) } as never,
    push: {
      sendToUser: async (p: { userId: string; payload: { data?: Record<string, unknown> } }) => {
        pushes.push({ userId: p.userId, kind: String(p.payload.data?.type ?? '') });
        return [];
      },
    } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };

  return {
    deps,
    emits,
    pushes,
    released,
    cache,
    block: (blockerId: string, blockedId: string) => blocks.set(blockerId, [...blockedBy(blockerId), blockedId]),
    blockBring: () => { bringBlocked.at = new Date(NOW); },
    cut: (userId: string) => notification.set(userId, { bringEnabled: false }),
    holdQuota: () => { gate = new Promise<void>((r) => { open = r; }); },
    releaseQuota: () => open(),
    stopped: () => emits.filter((e) => e.endsWith('|bring:stopped')),
    rings: () => emits.filter((e) => e.endsWith('|bring:ring')),
  };
}

/** Lance un envoi et le tient dans sa phase de décompte, le temps d'un geste concurrent. */
async function duringSend(w: World, gesture: () => Promise<void>) {
  w.holdQuota();
  const sending = sendBring(w.deps, MOI, AUTRE);
  await new Promise((r) => setImmediate(r));
  await gesture();
  w.releaseQuota();
  return sending;
}

describe('#14469 — un arrêt n’est annoncé que pour un Bring qui a sonné', () => {
  it('l’expéditeur bloque pendant l’envoi : le bloqué n’apprend rien — ni sonnerie, ni arrêt, ni push', async () => {
    const w = world();
    const out = await duringSend(w, async () => {
      w.block(MOI, AUTRE);
      await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    });

    expect(out).toMatchObject({ ok: false });
    expect(w.rings()).toEqual([]);
    expect(w.stopped()).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect(w.cache.store.size).toBe(0);
  });

  it('le destinataire bloque le Bring pendant l’envoi : effacement silencieux, décompte rendu une fois', async () => {
    const w = world();
    const out = await duringSend(w, async () => {
      w.blockBring();
      await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    });

    expect(out).toMatchObject({ ok: false });
    expect(w.rings()).toEqual([]);
    expect(w.stopped()).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
  });

  it('la réception coupée pendant l’envoi : rien ne sonne, rien n’est annoncé', async () => {
    const w = world();
    const out = await duringSend(w, async () => {
      w.cut(AUTRE);
      await stopBringsOnReceptionCut(w.deps, AUTRE);
    });

    expect(out).toMatchObject({ ok: false });
    expect(w.rings()).toEqual([]);
    expect(w.stopped()).toEqual([]);
    expect(w.pushes).toEqual([]);
  });

  it('un Bring qui a sonné puis est bloqué s’arrête toujours chez son destinataire', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.blockBring();
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.stopped()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect(w.pushes.filter((p) => p.userId === AUTRE).map((p) => p.kind)).toContain('bring_stopped');
    expect(w.cache.store.size).toBe(0);
  });

  it('arbitre : un blocage qui prend la marque avant l’envoi l’éteint en silence, et l’envoi ne sonne plus', async () => {
    const w = world();
    const stopOnMark = {
      ...w.cache,
      setnx: async (k: string, v: string, ttl?: number) => {
        if (k.startsWith('bring:ringing:')) {
          w.block(MOI, AUTRE);
          await stopBringsOnBlock({ ...w.deps, cache: w.cache }, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
        }
        return w.cache.setnx(k, v, ttl);
      },
    };
    const out = await sendBring({ ...w.deps, cache: stopOnMark }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(w.rings()).toEqual([]);
    expect(w.stopped()).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
  });
});

