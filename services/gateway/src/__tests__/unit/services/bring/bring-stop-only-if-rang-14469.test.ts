/**
 * #14469 — un arrêt n'est annoncé que pour un Bring qui a SONNÉ. Un blocage, une coupure
 * de réception ou une annulation qui croise l'envoi AVANT la sonnerie efface le Bring en
 * silence : ni `bring:stopped`, ni push d'arrêt, et le décompte est rendu. Sinon le bloqué
 * apprenait qu'un Bring venait d'être tenté, et le blocage avec.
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

function world() {
  const emits: string[] = [];
  const pushes: string[] = [];
  const released: string[] = [];
  const store = new Map<string, string>();
  const blocked = { user: false, bring: null as Date | null };
  const notification = new Map<string, Record<string, unknown>>();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => (blocked.user ? { id: 'b' } : null) },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: blocked.bring }) },
      userPreferences: {
        findUnique: async (a: { where: { userId: string } }) => {
          const stored = notification.get(a.where.userId);
          return stored ? { notification: stored } : null;
        },
      },
    } as never,
    cache: {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => { store.set(k, v); },
      setnx: async (k: string, v: string) => { if (store.has(k)) return false; store.set(k, v); return true; },
      del: async (k: string) => { store.delete(k); },
    },
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: {
      consume: async (_perDay, _key, cost) => { if (cost > 0) await gate; return { remaining: 2, exceeded: false }; },
      release: async (_perDay, key) => { released.push(key); },
    },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}|${ev}`); } }) } as never,
    push: {
      sendToUser: async (p: { userId: string; payload: { data?: Record<string, unknown> } }) => {
        pushes.push(`${p.userId}|${String(p.payload.data?.type ?? '')}`);
        return [];
      },
    } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  const tick = () => new Promise((r) => setImmediate(r));
  const announced = () => [...emits, ...pushes].filter((e) => e.includes('stopped'));
  const rang = () => emits.filter((e) => e.endsWith('|bring:ring'));
  return { deps, emits, pushes, released, store, blocked, notification, release, tick, announced, rang };
}

describe('#14469 — un arrêt n’est annoncé que pour un Bring qui a sonné', () => {
  it('l’expéditeur bloque le destinataire avant la sonnerie : le bloqué ne reçoit ni sonnerie ni arrêt, le décompte est rendu', async () => {
    const w = world();
    const sending = sendBring(w.deps, MOI, AUTRE);
    await w.tick();

    w.blocked.user = true;
    await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    w.release();
    const out = await sending;

    expect(out).toMatchObject({ ok: false });
    expect(w.rang()).toEqual([]);
    expect(w.announced()).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect(w.store.size).toBe(0);
  });

  it('le destinataire bloque le Bring avant la sonnerie : rien n’est annoncé à personne', async () => {
    const w = world();
    const sending = sendBring(w.deps, MOI, AUTRE);
    await w.tick();

    w.blocked.bring = new Date(NOW);
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    w.release();
    await sending;

    expect(w.rang()).toEqual([]);
    expect(w.announced()).toEqual([]);
    expect(w.store.size).toBe(0);
  });

  it('une coupure de réception avant la sonnerie : rien n’est annoncé', async () => {
    const w = world();
    const sending = sendBring(w.deps, MOI, AUTRE);
    await w.tick();

    w.notification.set(AUTRE, { bringEnabled: false });
    await stopBringsOnReceptionCut(w.deps, AUTRE);
    w.release();
    await sending;

    expect(w.rang()).toEqual([]);
    expect(w.announced()).toEqual([]);
  });

  it('une annulation entre l’écriture de l’état et la sonnerie efface en silence : le destinataire ne reçoit rien, le premier envoi ne sonne pas', async () => {
    const w = world();
    let judged = 0;
    let rejudge!: () => void;
    const held = new Promise<void>((r) => { rejudge = r; });
    const settings = { findUnique: async () => { judged += 1; if (judged === 2) await held; return { bringBlockedAt: null }; } };
    const deps: BringDeps = { ...w.deps, prisma: { ...(w.deps.prisma as object), relationFeatureSetting: settings } as never };
    w.release();
    const first = sendBring(deps, MOI, AUTRE);
    for (let i = 0; i < 10 && judged < 2; i += 1) await w.tick();
    const second = await sendBring({ ...deps, prisma: { ...(w.deps.prisma as object) } as never }, MOI, AUTRE);
    const bringId = second.ok ? second.data.bringId : '';

    expect(await stopBring(deps, MOI, bringId)).toMatchObject({ ok: true, status: 200 });
    rejudge();
    await first;

    expect(w.rang()).toEqual([]);
    expect(w.announced()).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect(w.store.size).toBe(0);
  });

  it('un blocage APRÈS la sonnerie arrête encore la sonnerie chez le destinataire, et rien chez le bloqué', async () => {
    const w = world();
    w.release();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    w.blocked.bring = new Date(NOW);
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(w.emits.filter((e) => e.endsWith('|bring:stopped'))).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect(w.pushes).toContain(`${AUTRE}|bring_stopped`);
    expect(w.announced().filter((e) => e.includes(MOI))).toEqual([]);
  });
});
