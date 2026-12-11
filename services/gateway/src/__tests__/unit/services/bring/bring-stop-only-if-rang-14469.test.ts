/**
 * #14469 — un arrêt n'est annoncé que pour un Bring qui a SONNÉ. Un blocage (ou la coupure
 * de « Recevoir des Bring ») acquitté pendant l'envoi efface le Bring en silence : le
 * destinataire bloqué n'apprend pas qu'un Bring venait d'être tenté (témoin A8 repris).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut, type BringDeps } from '../../../../services/bring/bringService';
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
    set: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    del: async (k: string) => { m.delete(k); },
  };
};

type Push = { readonly userId: string; readonly type: string };

function harness(options: { readonly gateQuota?: Promise<void> } = {}) {
  const emits: string[] = [];
  const pushes: Push[] = [];
  const released: string[] = [];
  const blocked = { at: null as Date | null };
  const reception = { cut: false };
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: blocked.at }) },
      userPreferences: { findUnique: async () => (reception.cut ? { notification: { bringEnabled: false } } : null) },
    } as never,
    cache: memCache(),
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: {
      consume: async () => { await options.gateQuota; return { remaining: 2, exceeded: false }; },
      release: async (_perDay, key) => { released.push(key); },
    },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}:${ev}`); } }) } as never,
    push: {
      sendToUser: async (p: { userId: string; payload: { data: { type: string } } }) => { pushes.push({ userId: p.userId, type: p.payload.data.type }); return []; },
    } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  return { deps, emits, pushes, released, blocked, reception };
}

const gated = () => {
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  return { gate, open };
};

const tick = () => new Promise((r) => setImmediate(r));
const stops = (emits: readonly string[]) => emits.filter((e) => e.endsWith('bring:stopped'));
const stopPushes = (pushes: readonly Push[]) => pushes.filter((p) => p.type === 'bring_stopped');

describe('#14469 — un arrêt n’est annoncé que pour un Bring qui a sonné', () => {
  it('A8 : l’expéditeur bloque le destinataire PENDANT l’envoi ⇒ le bloqué ne reçoit ni sonnerie, ni arrêt, ni push', async () => {
    const { gate, open } = gated();
    const h = harness({ gateQuota: gate });
    const sending = sendBring(h.deps, MOI, AUTRE);
    await tick();
    h.blocked.at = new Date(NOW);
    await stopBringsOnBlock(h.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    open();
    const out = await sending;

    expect(out).toMatchObject({ ok: false });
    expect(h.emits.filter((e) => e.startsWith(`user:${AUTRE}`))).toEqual([]);
    expect(h.pushes.filter((p) => p.userId === AUTRE)).toEqual([]);
    expect(h.released).toHaveLength(1);
  });

  it('le destinataire bloque le Bring PENDANT l’envoi ⇒ rien ne sonne et aucun arrêt n’est annoncé', async () => {
    const { gate, open } = gated();
    const h = harness({ gateQuota: gate });
    const sending = sendBring(h.deps, MOI, AUTRE);
    await tick();
    h.blocked.at = new Date(NOW);
    await stopBringsOnBlock(h.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    open();
    await sending;

    expect(h.emits).toEqual([]);
    expect(h.pushes).toEqual([]);
  });

  it('« Recevoir des Bring » coupé PENDANT l’envoi ⇒ effacement silencieux', async () => {
    const { gate, open } = gated();
    const h = harness({ gateQuota: gate });
    const sending = sendBring(h.deps, MOI, AUTRE);
    await tick();
    h.reception.cut = true;
    await stopBringsOnReceptionCut(h.deps, AUTRE);
    open();
    await sending;

    expect(h.emits).toEqual([]);
    expect(h.pushes).toEqual([]);
  });

  it('un Bring qui SONNE : le blocage par l’expéditeur arrête la sonnerie chez le destinataire, comme avant', async () => {
    const h = harness();
    const out = await sendBring(h.deps, MOI, AUTRE);
    expect(out).toMatchObject({ ok: true, status: 201 });

    h.blocked.at = new Date(NOW);
    await stopBringsOnBlock(h.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    await tick();

    expect(stops(h.emits).sort()).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`].sort());
    expect(stopPushes(h.pushes).map((p) => p.userId)).toEqual([AUTRE, AUTRE]);
  });

  it('un Bring qui SONNE s’arrête aux deux par un geste ordinaire, et ne s’annonce plus une seconde fois', async () => {
    const h = harness();
    const out = await sendBring(h.deps, MOI, AUTRE);
    if (!out.ok) throw new Error('Bring refusé');

    await stopBring(h.deps, AUTRE, out.data.bringId);
    await stopBringsOnBlock(h.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    await tick();

    expect(stops(h.emits).sort()).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`].sort());
    expect(stopPushes(h.pushes)).toHaveLength(2);
  });
});
