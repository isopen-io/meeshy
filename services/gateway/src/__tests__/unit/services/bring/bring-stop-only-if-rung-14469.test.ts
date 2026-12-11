/**
 * #14469 — un arrêt n'est annoncé au DESTINATAIRE que pour un Bring qui a SONNÉ chez
 * lui. Un blocage (ou une coupure) posé pendant l'envoi efface le Bring en silence :
 * quand l'expéditeur bloque, le bloqué n'apprend pas qu'un Bring venait d'être tenté.
 * La marque « a sonné » est posée AVANT la sonnerie, et l'état est relu juste après
 * (pierre tombale) : jamais une sonnerie sans arrêt, jamais un arrêt sans sonnerie.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import {
  sendBring,
  stopBring,
  stopBringsOnBlock,
  stopBringsOnReceptionCut,
  type BringDeps,
} from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

type Hook = (key: string) => Promise<void>;

function world() {
  const emits: string[] = [];
  const pushes: Array<{ readonly userId: string; readonly kind: string }> = [];
  const released: string[] = [];
  const store = new Map<string, string>();
  const state = { blocked: null as Date | null, receives: true, afterSet: (async () => undefined) as Hook, beforeConsume: async () => undefined };
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: state.blocked }) },
      userPreferences: { findUnique: async () => (state.receives ? null : { notification: { bringEnabled: false } }) },
    } as never,
    cache: {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => { store.set(k, v); await state.afterSet(k); },
      setnx: async (k: string, v: string) => { if (store.has(k)) return false; store.set(k, v); return true; },
      del: async (k: string) => { store.delete(k); },
    },
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: {
      consume: async () => { await state.beforeConsume(); return { remaining: 2, exceeded: false }; },
      release: async (_p, key) => { released.push(key); },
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
  const heard = (userId: string) => emits.filter((e) => e.startsWith(`${ROOMS.user(userId)}|`));
  const stopPushes = () => pushes.filter((p) => p.kind === 'bring_stopped');
  return { deps, emits, pushes, released, store, state, heard, stopPushes };
}

/** Bloque PENDANT l'envoi : après l'inscription, avant le décompte — le Bring n'a pas encore sonné. */
function blockDuringSend(w: ReturnType<typeof world>, block: () => Promise<void>) {
  let once = false;
  w.state.beforeConsume = async () => {
    if (once) return;
    once = true;
    await block();
  };
}

describe('#14469 — un arrêt n’est annoncé au destinataire que pour un Bring qui a sonné', () => {
  it('l’expéditeur bloque pendant l’envoi : le bloqué ne reçoit ni sonnerie, ni arrêt, ni push', async () => {
    const w = world();
    blockDuringSend(w, async () => {
      w.state.blocked = new Date(NOW);
      await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    });

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(w.heard(AUTRE)).toEqual([]);
    expect(w.pushes.filter((p) => p.userId === AUTRE)).toEqual([]);
    expect(w.released).toHaveLength(1);
  });

  it('le destinataire bloque le Bring pendant l’envoi : rien ne sonne et aucun arrêt ne part', async () => {
    const w = world();
    blockDuringSend(w, async () => {
      w.state.blocked = new Date(NOW);
      await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    });

    await sendBring(w.deps, MOI, AUTRE);

    expect(w.emits).toEqual([]);
    expect(w.stopPushes()).toEqual([]);
  });

  it('un Bring qui a sonné s’arrête toujours chez le destinataire quand l’expéditeur le bloque', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });

    await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });

    expect(w.heard(AUTRE)).toEqual([`${ROOMS.user(AUTRE)}|bring:ring`, `${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect(w.stopPushes().map((p) => p.userId)).toEqual([AUTRE, AUTRE]);
  });

  it('pierre tombale : un arrêt qui passe entre la marque et la sonnerie empêche la sonnerie, et l’arrêt est annoncé', async () => {
    const w = world();
    let once = false;
    w.state.afterSet = async (key) => {
      if (once || !key.startsWith('bring:rung:')) return;
      once = true;
      w.state.blocked = new Date(NOW);
      await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    };

    const out = await sendBring(w.deps, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false });
    expect(w.emits.filter((e) => e.endsWith('|bring:ring'))).toEqual([]);
    expect(w.heard(AUTRE)).toEqual([`${ROOMS.user(AUTRE)}|bring:stopped`]);
    expect(w.released).toHaveLength(1);
  });

  it('une coupure de réception pendant l’envoi efface en silence', async () => {
    const w = world();
    blockDuringSend(w, async () => {
      w.state.receives = false;
      await stopBringsOnReceptionCut(w.deps, AUTRE);
    });

    await sendBring(w.deps, MOI, AUTRE);

    expect(w.emits).toEqual([]);
    expect(w.stopPushes()).toEqual([]);
  });

  it('l’expéditeur annule un Bring qui n’a pas encore sonné : seul l’expéditeur l’entend, le destinataire rien', async () => {
    const w = world();
    let cancelled: unknown = null;
    blockDuringSend(w, async () => {
      const id = [...w.store.keys()].find((k) => k.startsWith('bring:pair:'));
      const bringId = JSON.parse(w.store.get(id ?? '') ?? '{}').bringId as string;
      w.store.set(`bring:${bringId}`, w.store.get(id ?? '') ?? '');
      cancelled = await stopBring(w.deps, MOI, bringId);
    });

    await sendBring(w.deps, MOI, AUTRE);

    expect(cancelled).toMatchObject({ ok: true });
    expect(w.heard(AUTRE)).toEqual([]);
    expect(w.stopPushes()).toEqual([]);
    expect(w.heard(MOI)).toEqual([`${ROOMS.user(MOI)}|bring:stopped`]);
  });
});
