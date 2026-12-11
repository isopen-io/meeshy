/**
 * #14469 — un arrêt de Bring n'est annoncé que pour un Bring qui a SONNÉ. Un blocage (ou une
 * coupure de réception) posé pendant la phase d'envoi efface le Bring en silence : le bloqué
 * n'apprend pas qu'un Bring venait d'être tenté, et le destinataire ne reçoit aucun « Bring
 * arrêté » pour une sonnerie qu'il n'a jamais entendue. Entre la sonnerie et l'arrêt, un
 * seul ARBITRE pris en SETNX : le premier écrit décide, si bien qu'aucun entrelacement ne
 * fait sonner sans arrêt possible ni n'annonce l'arrêt d'un Bring muet.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBringsOnBlock, stopBringsOnReceptionCut, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

type Gate = { readonly wait: Promise<void>; readonly open: () => void };
const gate = (): Gate => {
  let open!: () => void;
  const wait = new Promise<void>((r) => { open = r; });
  return { wait, open };
};
const tick = () => new Promise((r) => setImmediate(r));

const memCache = (hooks: { readonly beforeSetnx?: (key: string) => Promise<void> } = {}) => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => { await hooks.beforeSetnx?.(k); if (m.has(k)) return false; m.set(k, v); return true; },
    del: async (k: string) => { m.delete(k); },
  };
};

function scene(options: {
  readonly consume?: BringDeps['quota']['consume'];
  readonly beforeSetnx?: (key: string) => Promise<void>;
  readonly receives?: { value: boolean };
} = {}) {
  const blocked = { at: null as Date | null };
  const emits: string[] = [];
  const pushes: string[] = [];
  const released: string[] = [];
  const cache = memCache({ beforeSetnx: options.beforeSetnx });
  const receives = options.receives ?? { value: true };
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: blocked.at }) },
      userPreferences: { findUnique: async () => ({ notification: { bringEnabled: receives.value } }) },
    } as never,
    cache,
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: {
      consume: options.consume ?? (async () => ({ remaining: 2, exceeded: false })),
      release: async (_perDay, key) => { released.push(key); },
    },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}:${ev}`); } }) } as never,
    push: { sendToUser: async (p: { readonly data?: Record<string, unknown> }) => { pushes.push(String(p.data?.type ?? 'push')); return []; } } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  return { deps, emits, pushes, released, cache, blocked, receives };
}

const stops = (emits: readonly string[]) => emits.filter((e) => e.endsWith('bring:stopped'));
const rings = (emits: readonly string[]) => emits.filter((e) => e.endsWith('bring:ring'));

describe('#14469 — un arrêt n’est notifié que pour un Bring qui a sonné', () => {
  it('A8 : l’expéditeur bloque pendant l’envoi ⇒ aucune sonnerie, aucun « Bring arrêté » chez personne, décompte rendu', async () => {
    const counting = gate();
    const s = scene({ consume: async () => { await counting.wait; return { remaining: 2, exceeded: false }; } });
    const sending = sendBring(s.deps, MOI, AUTRE);
    await tick();
    s.blocked.at = new Date(NOW);
    await stopBringsOnBlock(s.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    counting.open();
    const out = await sending;

    expect(out).toMatchObject({ ok: false });
    expect(rings(s.emits)).toEqual([]);
    expect(stops(s.emits)).toEqual([]);
    expect(s.pushes).toEqual([]);
    expect(s.released).toHaveLength(1);
    expect([...s.cache.store.keys()]).toEqual([expect.stringMatching(/^bring:rang:/)]);
  });

  it('le destinataire bloque le Bring pendant l’envoi ⇒ rien n’est annoncé, à lui non plus', async () => {
    const counting = gate();
    const s = scene({ consume: async () => { await counting.wait; return { remaining: 2, exceeded: false }; } });
    const sending = sendBring(s.deps, MOI, AUTRE);
    await tick();
    s.blocked.at = new Date(NOW);
    await stopBringsOnBlock(s.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    counting.open();
    await sending;

    expect(rings(s.emits)).toEqual([]);
    expect(stops(s.emits)).toEqual([]);
    expect(s.pushes).toEqual([]);
  });

  it('un Bring qui SONNE reste arrêté et annoncé au blocage — à celui qui bloque et au destinataire, jamais au bloqué', async () => {
    const s = scene();
    await sendBring(s.deps, MOI, AUTRE);
    s.blocked.at = new Date(NOW);
    await stopBringsOnBlock(s.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });

    expect(rings(s.emits)).toEqual([`user:${AUTRE}:bring:ring`]);
    expect(stops(s.emits).sort()).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`].sort());
    expect(s.cache.store.has(`bring:pair:${MOI}:${AUTRE}`)).toBe(false);
  });

  it('arbitre : le blocage prend l’arbitre avant la sonnerie ⇒ rien ne sonne, rien n’est annoncé, décompte rendu', async () => {
    const marking = gate();
    const reached = gate();
    const paused = { once: false };
    const s = scene({
      beforeSetnx: async (key) => {
        if (!key.startsWith('bring:rang:') || paused.once) return;
        paused.once = true;
        reached.open();
        await marking.wait;
      },
    });
    const sending = sendBring(s.deps, MOI, AUTRE);
    await reached.wait;
    s.blocked.at = new Date(NOW);
    const blocking = stopBringsOnBlock(s.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    await tick();
    marking.open();
    await blocking;
    const out = await sending;

    expect(out).toMatchObject({ ok: false });
    expect(rings(s.emits)).toEqual([]);
    expect(stops(s.emits)).toEqual([]);
    expect(s.pushes).toEqual([]);
    expect(s.released).toHaveLength(1);
  });

  it('arbitre : la sonnerie a pris l’arbitre avant le blocage ⇒ elle part, et son arrêt est annoncé au destinataire qui l’a entendue et à celui qui bloque', async () => {
    const ringing = gate();
    const s = scene();
    const io = s.deps.io as unknown as { to: (room: string) => { emit: (ev: string) => void } };
    const deps: BringDeps = {
      ...s.deps,
      io: {
        to: (room: string) => ({
          emit: (ev: string) => {
            io.to(room).emit(ev);
            if (ev === 'bring:ring') ringing.open();
          },
        }),
      } as never,
    };
    const sending = sendBring(deps, AUTRE, MOI);
    await ringing.wait;
    s.blocked.at = new Date(NOW);
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    await sending;

    expect(rings(s.emits)).toEqual([`user:${MOI}:bring:ring`]);
    expect(stops(s.emits).sort()).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`].sort());
  });

  it('un Bring d’avant l’arbitre (sans marque) qui sonne au déploiement reste arrêté et annoncé au blocage', async () => {
    const s = scene();
    const legacy = { bringId: 'a'.repeat(24), fromUserId: MOI, toUserId: AUTRE, sentAt: NOW.toISOString(), expiresAt: NOW.toISOString(), quotaKey: 'k', perDay: 3 };
    s.cache.store.set(`bring:pair:${MOI}:${AUTRE}`, JSON.stringify(legacy));
    s.cache.store.set(`bring:${legacy.bringId}`, JSON.stringify(legacy));
    await stopBringsOnBlock(s.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(stops(s.emits)).toEqual([`user:${AUTRE}:bring:stopped`]);
  });

  it('couper « Recevoir des Bring » pendant l’envoi efface en silence : aucun arrêt sur les appareils du destinataire', async () => {
    const counting = gate();
    const receives = { value: true };
    const s = scene({ receives, consume: async () => { await counting.wait; return { remaining: 2, exceeded: false }; } });
    const sending = sendBring(s.deps, MOI, AUTRE);
    await tick();
    receives.value = false;
    await stopBringsOnReceptionCut(s.deps, AUTRE);
    counting.open();
    const out = await sending;

    expect(out).toMatchObject({ ok: false });
    expect(rings(s.emits)).toEqual([]);
    expect(stops(s.emits)).toEqual([]);
    expect(s.pushes).toEqual([]);
  });
});
