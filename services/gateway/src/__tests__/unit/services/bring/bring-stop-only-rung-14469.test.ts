/**
 * #14469 — un arrêt n'est NOTIFIÉ que pour un Bring qui a sonné. Un blocage (ou une
 * coupure de réception) qui tombe pendant l'envoi efface le Bring EN SILENCE : celui
 * qui le reçoit n'apprend pas qu'un Bring venait d'être tenté, et celui qu'on bloque
 * n'apprend pas qu'on l'a bloqué. La marque « a sonné » et la pierre tombale se lisent
 * en croix (chacun écrit la sienne, puis relit celle de l'autre) : au moins l'un des
 * deux voit l'autre, si bien qu'un Bring ne sonne jamais APRÈS un arrêt silencieux.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string, blockedUserIds: readonly string[]) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null, blockedUserIds,
});

type Hook = (key: string) => Promise<void>;

const memCache = (beforeSetnx: { current: Hook }) => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => {
      await beforeSetnx.current(k);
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
  const blocks = new Map<string, readonly string[]>();
  const notification = new Map<string, Record<string, unknown>>();
  const quotaGate = { current: async () => undefined as void };
  const beforeSetnx = { current: (async () => undefined) as Hook };
  const cache = memCache(beforeSetnx);
  const blockedBetween = (a: string, b: string) => (blocks.get(a) ?? []).includes(b) || (blocks.get(b) ?? []).includes(a);
  const deps: BringDeps = {
    prisma: {
      user: {
        findUnique: async (a: { where: { id: string } }) => user(a.where.id, blocks.get(a.where.id) ?? []),
        findFirst: async (a: { where: { OR: Array<{ id: string; blockedUserIds: { has: string } }> } }) => {
          const [first] = a.where.OR;
          return first && blockedBetween(first.id, first.blockedUserIds.has) ? { id: first.id } : null;
        },
      },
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
    quota: {
      consume: async () => { await quotaGate.current(); return { remaining: 2, exceeded: false }; },
      release: async (_perDay, key) => { released.push(key); },
    },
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
  const block = (blockerId: string, blockedId: string) => blocks.set(blockerId, [...(blocks.get(blockerId) ?? []), blockedId]);
  const cut = (userId: string) => notification.set(userId, { bringEnabled: false });
  const of = (suffix: string) => emits.filter((e) => e.endsWith(`|${suffix}`));
  return { deps, emits, pushes, released, cache, block, cut, of, quotaGate, beforeSetnx };
}

const pause = () => new Promise<void>((r) => setImmediate(r));

describe('#14469 — un arrêt n’est notifié que pour un Bring qui a sonné', () => {
  it('l’expéditeur bloque le destinataire PENDANT l’envoi : rien ne sonne, et le destinataire n’apprend rien', async () => {
    const w = world();
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    w.quotaGate.current = () => gate;

    const sending = sendBring(w.deps, MOI, AUTRE);
    await pause();
    w.block(MOI, AUTRE);
    await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    open();
    const out = await sending;

    expect(out).toMatchObject({ ok: false });
    expect(w.of('bring:ring')).toEqual([]);
    expect(w.of('bring:stopped')).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
  });

  it('le blocage tombe ENTRE le rejugement et la sonnerie : la pierre tombale retient la sonnerie, sans arrêt notifié', async () => {
    const w = world();
    w.beforeSetnx.current = async (key) => {
      if (!key.startsWith('bring:rang:')) return;
      w.beforeSetnx.current = async () => undefined;
      w.block(MOI, AUTRE);
      await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    };

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 403, code: 'BRING_NOT_ALLOWED' });
    expect(w.of('bring:ring')).toEqual([]);
    expect(w.of('bring:stopped')).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect([...w.cache.store.keys()].filter((k) => k.startsWith('bring:pair:') || /^bring:[0-9a-f]{24}$/.test(k))).toEqual([]);
  });

  it('une coupure de réception PENDANT l’envoi efface le Bring en silence, sur les appareils du destinataire aussi', async () => {
    const w = world();
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    w.quotaGate.current = () => gate;

    const sending = sendBring(w.deps, MOI, AUTRE);
    await pause();
    w.cut(AUTRE);
    await stopBringsOnReceptionCut(w.deps, AUTRE);
    open();
    await sending;

    expect(w.of('bring:ring')).toEqual([]);
    expect(w.of('bring:stopped')).toEqual([]);
    expect(w.pushes).toEqual([]);
  });

  it('un Bring qui a SONNÉ s’arrête toujours chez le destinataire quand l’expéditeur le bloque', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.block(MOI, AUTRE);
    await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });

    expect(w.of('bring:stopped').sort()).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`, `${ROOMS.user(MOI)}|bring:stopped`].sort());
    expect(w.pushes.filter((p) => p.userId === AUTRE).map((p) => p.kind)).toContain('bring_stopped');
  });

  it('un second relevé après l’arrêt d’un Bring qui a sonné n’émet rien de plus', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);
    w.block(AUTRE, MOI);
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    const after = w.emits.length;

    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(w.emits.length).toBe(after);
    expect(w.of('bring:stopped').filter((e) => e.startsWith(`${ROOMS.user(MOI)}|`))).toEqual([]);
  });

  it('une annulation qui croise la sonnerie pose la pierre tombale : le Bring ne sonne pas APRÈS son arrêt', async () => {
    const w = world();
    w.beforeSetnx.current = async (key) => {
      if (!key.startsWith('bring:rang:')) return;
      w.beforeSetnx.current = async () => undefined;
      await stopBring(w.deps, MOI, key.slice('bring:rang:'.length));
    };

    await sendBring(w.deps, MOI, AUTRE);

    expect(w.of('bring:ring')).toEqual([]);
    expect(w.pushes.map((p) => p.kind).filter((k) => k === 'bring_ring' || k === 'bring')).toEqual([]);
  });

  it('un second appui rend l’identifiant avant la sonnerie, l’expéditeur annule : rien ne sonne, et le destinataire n’apprend rien', async () => {
    const w = world();
    w.beforeSetnx.current = async (key) => {
      if (!key.startsWith('bring:rang:')) return;
      w.beforeSetnx.current = async () => undefined;
      const second = await sendBring(w.deps, MOI, AUTRE);
      if (!second.ok) throw new Error('le second appui devait rendre le même Bring');
      expect(await stopBring(w.deps, MOI, second.data.bringId)).toMatchObject({ ok: true, status: 200 });
    };

    await sendBring(w.deps, MOI, AUTRE);

    expect(w.of('bring:ring')).toEqual([]);
    expect(w.of('bring:stopped')).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
  });
});
